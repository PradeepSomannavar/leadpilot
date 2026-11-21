import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

const COMPOSES = ["docker-compose.yml", "docker-compose.prod.yml", "docker-compose.local.yml"] as const;

/** Linhas que DECLARAM variável (chave YAML), ignorando comentário e prosa. */
function chavesDeHook(texto: string): string[] {
  return texto
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("WHATSAPP_HOOK_HMAC"))
    .map((l) => l.split(":")[0]!.trim());
}

describe("o WAHA recebe o segredo sob o nome que ele documenta", () => {
  it.each([...COMPOSES])("`%s` entrega em WHATSAPP_HOOK_HMAC_KEY", (arquivo) => {
    const texto = fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
    const chaves = chavesDeHook(texto);
    expect(chaves.length, `nenhuma chave WHATSAPP_HOOK_HMAC* declarada em ${arquivo}`).toBeGreaterThan(0);
    expect(
      chaves,
      `${arquivo} declara ${chaves.join(", ")} — o WAHA só assina sob WHATSAPP_HOOK_HMAC_KEY`,
    ).toEqual(chaves.map(() => "WHATSAPP_HOOK_HMAC_KEY"));
  });

  it("o valor entregue é o segredo que o app confere (WAHA_HMAC_SECRET)", () => {
    const env = fs.readFileSync(path.join(RAIZ, "lib/env.ts"), "utf8");
    expect(env).toMatch(/^  WAHA_HMAC_SECRET:/m);
    for (const arquivo of COMPOSES) {
      const texto = fs.readFileSync(path.join(RAIZ, arquivo), "utf8");
      expect(
        texto,
        `${arquivo} não interpola \${WAHA_HMAC_SECRET} na chave do HMAC`,
      ).toContain("WHATSAPP_HOOK_HMAC_KEY: ${WAHA_HMAC_SECRET}");
    }
  });
});
