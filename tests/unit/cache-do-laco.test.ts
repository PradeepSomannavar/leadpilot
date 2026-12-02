import type { LanguageModelUsage } from "ai";
import { describe, expect, it } from "vitest";

import { passoSeguinteLeuOCache } from "@/scripts/lib/cache-do-laco";

const use = (read: number, written: number, entry = read + written + 3): Pick<LanguageModelUsage, "inputTokenDetails" | "inputTokens"> => ({
  inputTokens: entry,
  inputTokenDetails: { noCacheTokens: entry - read - written, cacheReadTokens: read, cacheWriteTokens: written },
});

describe("the next step of the loop read the cache that the previous one left", () => {
  it("reading equal to writing in step 1 passes, even with its prompt 3 tokens higher", () => {
    expect(passoSeguinteLeuOCache(use(0, 4100), use(4100, 60))).toEqual({ deixado: 4100, lido: 4100, ok: true });
  });

  it("what step 1 READ was also left in the cache and has to be read again", () => {
    expect(passoSeguinteLeuOCache(use(4096, 40), use(4136, 30)).ok).toBe(true);
    expect(passoSeguinteLeuOCache(use(4096, 40), use(4096, 70)).ok).toBe(false);
  });

  it("reading less than left fails; nothing left is a blind probe and fails", () => {
    expect(passoSeguinteLeuOCache(use(0, 4100), use(2048, 2100)).ok).toBe(false);
    expect(passoSeguinteLeuOCache(use(0, 0), use(0, 0)).ok).toBe(false);
  });
});
