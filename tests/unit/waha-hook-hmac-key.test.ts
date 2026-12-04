import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const COMPOSES = ["docker-compose.yml", "docker-compose.prod.yml", "docker-compose.local.yml"] as const;


function keysOfHook(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("WHATSAPP_HOOK_HMAC"))
    .map((l) => l.split(":")[0]!.trim());
}

describe("the WAHA receives the secret under the name it documents", () => {
  it.each([...COMPOSES])("`%s` delivery on WHATSAPP_HOOK_HMAC_KEY", (file) => {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    const keys = keysOfHook(text);
    expect(keys.length, `nenhuma chave WHATSAPP_HOOK_HMAC* declarada em ${file}`).toBeGreaterThan(0);
    expect(
      keys,
      `${file} declara ${keys.join(", ")} — o WAHA só assina sob WHATSAPP_HOOK_HMAC_KEY`,
    ).toEqual(keys.map(() => "WHATSAPP_HOOK_HMAC_KEY"));
  });

  it("the value delivered is the secret that the app checks (WAHA_HMAC_SECRET)", () => {
    const env = fs.readFileSync(path.join(ROOT, "lib/env.ts"), "utf8");
    expect(env).toMatch(/^  WAHA_HMAC_SECRET:/m);
    for (const file of COMPOSES) {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(
        text,
        `${file} não interpola \${WAHA_HMAC_SECRET} na chave do HMAC`,
      ).toContain("WHATSAPP_HOOK_HMAC_KEY: ${WAHA_HMAC_SECRET}");
    }
  });
});
