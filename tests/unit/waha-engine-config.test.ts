import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const COMPOSE_FILES = ["docker-compose.yml", "docker-compose.prod.yml"];

describe("WAHA engine config (self-host)", () => {
  for (const file of COMPOSE_FILES) {
    const content = readFileSync(path.resolve(__dirname, "../../", file), "utf8");

    it(`${file}: uses WHATSAPP_DEFAULT_ENGINE (name that WAHA reads)`, () => {
      expect(content).toMatch(/WHATSAPP_DEFAULT_ENGINE:/);
    });

    it(`${file}: DOES NOT use WAHA_DEFAULT_ENGINE (wrong name → appears on WEBJS)`, () => {

      const activeLines = content
        .split("\n")
        .filter((l) => !l.trim().startsWith("#"));
      expect(activeLines.join("\n")).not.toMatch(/WAHA_DEFAULT_ENGINE:/);
    });

    it(`${file}: engine default is NOWEB (stable, without browser)`, () => {
      expect(content).toMatch(/WHATSAPP_DEFAULT_ENGINE:\s*(\$\{WHATSAPP_DEFAULT_ENGINE:-NOWEB\}|NOWEB)/);
    });

    it(`${file}: resumes STOPPED sessions after container restart`, () => {
      expect(content).toMatch(
        /WHATSAPP_RESTART_ALL_SESSIONS:\s*"(\$\{WHATSAPP_RESTART_ALL_SESSIONS:-True\}|True)"/,
      );
    });
  }
});
