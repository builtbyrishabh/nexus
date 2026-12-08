#!/usr/bin/env python3
# Adapted from Rakazo (https://github.com/elie222/rakazo), Apache-2.0.
"""Turns the screenshot agent's JSON into a section of the pull request description.

The agent browsed a preview built from the pull request, so its JSON and images are untrusted.
Only PNG files it saved, and plain-text captions, get through.

  pr-screenshots.py context PR_JSON_FILE DIFF_FILE
      prints the pull request context, truncated to fit the model input budget
  pr-screenshots.py contract
      prints the agent's browser tools and output schema as step outputs
  pr-screenshots.py obsolete PR_JSON_FILE SHA
      exits 0 when the pull request closed or moved past SHA
  pr-screenshots.py prepare RESULT_JSON SHOTS_DIR BASE_URL SHA OUT_DIR
      writes OUT_DIR/uploads.txt (one file name per line) and OUT_DIR/section.md
  pr-screenshots.py splice BODY_FILE SECTION_FILE
      prints BODY_FILE with the screenshot section replaced, added, or removed
"""

import json
import re
import sys
from pathlib import Path

START = "<!-- nexus-pr-screenshots:start -->"
END = "<!-- nexus-pr-screenshots:end -->"
CONTRACT = json.loads(Path(__file__).with_name("pr-screenshot-contract.json").read_text())
MAX_SHOTS = CONTRACT["schema"]["properties"]["screenshots"]["maxItems"]
MAX_CAPTION = 200
MAX_BYTES = 5 * 1024 * 1024
FILE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.png$")
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
# Bound how much pull request data a single screenshot run sends to the model.
MAX_CONTEXT_JSON = 100_000
MAX_BODY_JSON = 16_000
MAX_FILES = 300


def json_size(text: str) -> int:
    return len(json.dumps(text))


def fit(text: str, budget: int) -> str:
    """The longest start of text whose JSON form fits in budget bytes."""
    if json_size(text) <= budget:
        return text
    low, high = 0, len(text)
    while low < high:
        mid = (low + high + 1) // 2
        if json_size(text[:mid]) <= budget:
            low = mid
        else:
            high = mid - 1
    return text[:low]


def context(pr: dict, diff: str) -> str:
    pr = dict(pr)
    pr["body"] = fit(str(pr.get("body") or ""), MAX_BODY_JSON)
    pr["changed_files"] = list(pr.get("changed_files") or [])[:MAX_FILES]
    head = f"<pull_request>\n{json.dumps(pr, indent=2)}\n</pull_request>\n\n<diff>\n"
    tail = "\n</diff>\n"
    return head + fit(diff, MAX_CONTEXT_JSON - json_size(head + tail)) + tail


def obsolete(pr: dict, sha: str) -> bool:
    return pr.get("state") != "open" or pr.get("head", {}).get("sha") != sha


def clean_caption(value: object) -> str:
    text = " ".join(str(value).split())[:MAX_CAPTION]
    # GitHub links bare addresses even when escaped, so a caption with one is dropped.
    if re.search(r"://|www\.|[A-Za-z0-9-]\.[A-Za-z]{2,}(/|\b)", text):
        return ""
    # Plain text only: no links, images, HTML, mentions, or markers.
    return re.sub(r"([\\`*_{}\[\]()<>#!|@~])", r"\\\1", text)


def saved_png(name: object, shots_dir: Path) -> bool:
    if not isinstance(name, str) or not FILE_NAME.match(name) or ".." in name:
        return False
    path = shots_dir / name
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_BYTES:
        return False
    with path.open("rb") as image:
        return image.read(len(PNG_MAGIC)) == PNG_MAGIC


def select(result: dict, shots_dir: Path) -> list[tuple[str, str]] | None:
    """(file, caption) for each requested screenshot, or None when any of them fails validation."""
    shots = result.get("screenshots")
    if not isinstance(shots, list) or len(shots) > MAX_SHOTS:
        return None
    selected: list[tuple[str, str]] = []
    for shot in shots:
        name = shot.get("file") if isinstance(shot, dict) else None
        if not saved_png(name, shots_dir) or name in (file for file, _ in selected):
            return None
        selected.append((name, clean_caption(shot.get("caption", ""))))
    return selected


def section(selected: list[tuple[str, str]], base_url: str, sha: str) -> str:
    if not selected:
        return ""
    lines = [START, f"<!-- pr-screenshots-commit: {sha} -->", "## Screenshots", ""]
    for number, (name, caption) in enumerate(selected, 1):
        if caption:
            lines.extend([caption, ""])
        lines.extend([f"![Screenshot {number}]({base_url.rstrip('/')}/{name})", ""])
    lines.append(END)
    return "\n".join(lines)


def splice(body: str, new_section: str) -> str:
    start = body.find(START)
    end = body.find(END, start + len(START)) if start != -1 else -1
    if not new_section and start == -1:
        return body
    if start != -1 and end != -1:
        if body[start:end + len(END)].replace("\r\n", "\n") == new_section.replace("\r\n", "\n"):
            return body
        before = body[:start].rstrip()
        after = body[end + len(END):].lstrip()
    else:
        # A start marker without an end would pair with the next section's end later.
        before, after = body.replace(START, "").rstrip(), ""
    parts = [part for part in (before, new_section, after) if part]
    return "\n\n".join(parts).rstrip() + "\n"


def read_markdown(path: str) -> str:
    # Preserve author line endings for no-op comparisons and description updates.
    with Path(path).open(newline="") as file:
        return file.read()


def main(argv: list[str]) -> int:
    if len(argv) == 4 and argv[1] == "context":
        pr = json.loads(Path(argv[2]).read_text(errors="replace"))
        # Only the start of a huge diff can fit, so the rest is never read.
        with open(argv[3], "rb") as file:
            diff = file.read(MAX_CONTEXT_JSON).decode(errors="replace")
        sys.stdout.write(context(pr, diff))
        return 0
    if len(argv) == 2 and argv[1] == "contract":
        print("schema=" + json.dumps(CONTRACT["schema"], separators=(",", ":")))
        return 0
    if len(argv) == 4 and argv[1] == "obsolete":
        return 0 if obsolete(json.loads(Path(argv[2]).read_text()), argv[3]) else 1
    if len(argv) == 7 and argv[1] == "prepare":
        _, _, result_json, shots_dir, base_url, sha, out_dir = argv
        if not re.fullmatch(r"[0-9a-f]{40}", sha):
            return 2
        try:
            result = json.loads(result_json)
        except json.JSONDecodeError:
            return 2
        selected = select(result, Path(shots_dir)) if isinstance(result, dict) else None
        if selected is None or type(result.get("complete")) is not bool:
            sys.stderr.write("Every screenshot the agent returned must be a PNG it saved.\n")
            return 2
        out = Path(out_dir)
        out.mkdir(parents=True, exist_ok=True)
        (out / "uploads.txt").write_text("".join(f"{name}\n" for name, _ in selected))
        (out / "section.md").write_text(section(selected, base_url, sha))
        return 0
    if len(argv) == 4 and argv[1] == "splice":
        sys.stdout.write(splice(read_markdown(argv[2]), read_markdown(argv[3]).strip()))
        return 0
    sys.stderr.write(__doc__ or "")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
