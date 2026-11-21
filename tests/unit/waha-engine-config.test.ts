import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const COMPOSE_FILES = ["docker-compose.yml", "docker-compose.prod.yml"];

describe("WAHA engine config (self-host)", () => {
  for (const file of COMPOSE_FILES) {
    const content = readFileSync(path.resolve(__dirname, "../../", file), "utf8");

    it(`${file}: usa WHATSAPP_DEFAULT_ENGINE (nome que o WAHA lê)`, () => {
      expect(content).toMatch(/WHATSAPP_DEFAULT_ENGINE:/);
    });

    it(`${file}: NÃO usa WAHA_DEFAULT_ENGINE (nome errado → cai no WEBJS)`, () => {
      // ignora comentários que mencionam o nome errado ao explicá-lo
      const activeLines = content
        .split("\n")
        .filter((l) => !l.trim().startsWith("#"));
      expect(activeLines.join("\n")).not.toMatch(/WAHA_DEFAULT_ENGINE:/);
    });

    it(`${file}: default da engine é NOWEB (estável, sem browser)`, () => {
      expect(content).toMatch(/WHATSAPP_DEFAULT_ENGINE:\s*(\$\{WHATSAPP_DEFAULT_ENGINE:-NOWEB\}|NOWEB)/);
    });

    it(`${file}: retoma sessões STOPPED depois de restart do container`, () => {
      expect(content).toMatch(
        /WHATSAPP_RESTART_ALL_SESSIONS:\s*"(\$\{WHATSAPP_RESTART_ALL_SESSIONS:-True\}|True)"/,
      );
    });
  }
});
