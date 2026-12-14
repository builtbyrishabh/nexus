import { describe, expect, it, onTestFinished, vi } from "vitest";
import { FatalError } from "workflow";

import {
  canRetryImport,
  IMPORT_RETRY_MESSAGE,
  ImportRefusedError,
  importErrorMessage,
  summarizeImport,
} from "~/server/domain/channel-import";
import { UserFacingError } from "~/server/domain/errors";

describe("channel import summary", () => {
  it("derives every count from item state", () => {
    const statuses = [
      "queued",
      "processing",
      "ingested",
      "ingested",
      "skipped",
      "failed",
    ] as const;

    expect(summarizeImport(statuses.map((status) => ({ status })))).toEqual({
      discovered: 6,
      queued: 1,
      processing: 1,
      ingested: 2,
      skipped: 1,
      failed: 1,
    });
  });

  it("reports an undiscovered job as all zeroes", () => {
    expect(summarizeImport([])).toEqual({
      discovered: 0,
      queued: 0,
      processing: 0,
      ingested: 0,
      skipped: 0,
      failed: 0,
    });
  });
});

describe("channel import retry transition", () => {
  it("relaunches interrupted submissions and retries terminal failures", () => {
    expect(canRetryImport("queued", 0)).toBe(true);
    expect(canRetryImport("queued", 0, "browser")).toBe(false);
    expect(canRetryImport("processing", 1, "browser")).toBe(true);
    expect(canRetryImport("completed", 0, "browser")).toBe(false);
    expect(canRetryImport("completed", 1, "browser")).toBe(true);
    expect(canRetryImport("discovering", 1)).toBe(false);
    expect(canRetryImport("processing", 1)).toBe(false);
    expect(canRetryImport("completed", 0)).toBe(false);
    expect(canRetryImport("completed", 1)).toBe(true);
    expect(canRetryImport("failed", 0)).toBe(true);
  });
});

describe("importErrorMessage", () => {
  it("keeps messages written for the user, bounded", () => {
    expect(importErrorMessage(new ImportRefusedError("FORBIDDEN", "Library video limit reached"))).toBe("Library video limit reached");
    expect(importErrorMessage(new UserFacingError("5e37ZT3SQbk: caption track returned no text"))).toBe("5e37ZT3SQbk: caption track returned no text");
    expect(importErrorMessage(new UserFacingError("x".repeat(1_001)))).toHaveLength(1_000);
  });

  it("logs anything else and shows one safe retry message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    onTestFinished(() => log.mockRestore());
    // What Drizzle throws for a failed insert: the SQL and its parameters.
    const database = new Error('Failed query: insert into "Nexus_source" ("title") values ($1)\nparams: Private title');
    for (const error of [database, new FatalError("step crashed"), null]) {
      expect(importErrorMessage(error)).toBe(IMPORT_RETRY_MESSAGE);
    }
    expect(log).toHaveBeenCalledWith(expect.any(String), database);
  });
});
