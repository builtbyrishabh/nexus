import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Metadata } from "next";
import Link from "next/link";

import { MessageResponse } from "~/components/ai-elements/message-response";

export const metadata: Metadata = {
  title: "Benchmarks",
  description: "Nexus catalog QA benchmark results, scoring methods, and reproducibility notes.",
};

export default async function BenchmarksPage() {
  const markdown = await readFile(join(process.cwd(), "docs", "BENCHMARKS.md"), "utf8");

  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-12">
      <nav aria-label="Benchmark navigation" className="mb-8 flex flex-wrap justify-between gap-3 text-sm">
        <Link href="/chats" className="font-medium text-primary hover:underline">
          Back to Nexus
        </Link>
        <a
          href="https://github.com/builtbyrishabh/nexus/blob/main/docs/BENCHMARKS.md"
          className="text-muted-foreground hover:text-primary hover:underline"
        >
          View on GitHub
        </a>
      </nav>
      <article>
        <MessageResponse mode="static" className="text-sm leading-relaxed [&_h1]:text-3xl sm:[&_h1]:text-4xl">
          {markdown}
        </MessageResponse>
      </article>
    </main>
  );
}
