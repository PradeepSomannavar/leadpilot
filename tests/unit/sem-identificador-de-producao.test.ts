import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";

import { describe, expect, it } from "vitest";

const HASHES_PROIBIDOS = new Set([
  "1dc5f97845cf6439fe2a47a0c4101c4cf57b0211c63ed8e7d07e3c46867387cb",
  "5832af35c7c2f293e344819bfc4868519762c4abd5e18ed730c9a5c8420c8d22",
  "e4e889a2bdb11363be183744c1572fa0e1b33be81f3b481be02cbe3790ea04b7",
]);

const AREAS = ["app", "lib", "workers", "components", "hooks", "tests", "docs"];



function files(): string[] {
  return execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...AREAS],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter((f) => f && fs.existsSync(f));
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");


const CANDIDATES = /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d])|(?<!\d)\d{8,16}(?!\d)/g;

describe("production identifiers do not return to the code", () => {
  it("no number or IPv4 of the code matches a prohibited hash", () => {
    const achados: string[] = [];
    for (const file of files()) {
      const text = fs.readFileSync(file, "utf8");
      for (const m of text.matchAll(CANDIDATES)) {
        if (HASHES_PROIBIDOS.has(sha256(m[0]))) {

          achados.push(`${file}:${text.slice(0, m.index).split("\n").length}`);
        }
      }
    }
    expect(achados, "troque por um valor sintético (ver o cabeçalho)").toEqual([]);
  });

  it("the probe sees the shapes it needs to see", () => {
    const find = (t: string) => [...t.matchAll(CANDIDATES)].map((m) => m[0]);
    expect(find('from: "100000000000001@lid"')).toEqual(["100000000000001"]);
    expect(find("+5511900000001@s.whatsapp.net")).toEqual(["5511900000001"]);
    expect(find("http://203.0.113.10:18080/")).toEqual(["203.0.113.10"]);
  });
});
