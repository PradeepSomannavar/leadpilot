import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");

describe("server keep-alive", () => {
  const inImage = Number(/KEEP_ALIVE_TIMEOUT=(\d+)/.exec(read("Dockerfile"))?.[1]);
  const inAnd2And = Number(/--keepAliveTimeout (\d+)/.exec(read("playwright.config.ts"))?.[1]);

  it("e2e uploads the server with the same deadline as the image", () => {
    expect(inImage).toBeGreaterThan(0);
    expect(inAnd2And).toBe(inImage);
  });

  it("the deadline passes after reusing the proxy (Caddy: 2 min; Traefik: 90 s)", () => {


    expect(inImage).toBeGreaterThan(120_000);
  });
});
