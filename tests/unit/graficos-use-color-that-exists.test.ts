import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const FOLDERS = ["app", "components", "hooks", "lib"];
const WITHOUT_FALLBACK = /hsl\(var\(--[a-z0-9-]+\)\)/g;

function sources(): string[] {
  return FOLDERS.flatMap((folder) =>
    (fs.readdirSync(path.join(ROOT, folder), { recursive: true }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .map((f) => path.join(folder, f)),
  );
}

describe("graph color points to token that paints", () => {
  it("no `hsl(var(--token))` no fallback in production code", () => {
    const achados = sources().flatMap((file) => {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      return [...text.matchAll(WITHOUT_FALLBACK)].map((m) => `${file}: ${m[0]}`);
    });
    expect(achados).toEqual([]);
  });

  it("the probe sees the pattern it prohibits (positive control)", () => {
    expect('stroke="hsl(var(--accent))"'.match(WITHOUT_FALLBACK)).toHaveLength(1);
    expect('stopColor="hsl(var(--chart-2,142 76% 36%))"'.match(WITHOUT_FALLBACK)).toBeNull();
  });
});
