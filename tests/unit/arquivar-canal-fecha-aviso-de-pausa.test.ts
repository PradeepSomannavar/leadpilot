import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ARCHIVES = /archived_at:\s*(now|agora|new Date)/;
const OF_TABLE = /from\("channel_sessions"\)/;
const CLOSES = /\b(sincronizarAvisoDePausa|fecharAvisoDePausaDoCanalArquivado)\(/;

const sources = execFileSync("git", ["ls-files", "app", "lib", "workers"], { encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));

const arquivam = sources.filter((f) => {
  const s = readFileSync(f, "utf8");
  return ARCHIVES.test(s) && OF_TABLE.test(s);
});

describe("archive channel closes pause notice", () => {
  it("the probe sees known filings (positive control)", () => {
    expect(arquivam).toEqual(
      expect.arrayContaining([
        "app/api/v1/channel-sessions/[id]/route.ts",
        "lib/channels/social/store.ts",
      ]),
    );
  });

  it("every file that archives channel_sessions calls the pause closer", () => {
    expect(arquivam.filter((f) => !CLOSES.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
