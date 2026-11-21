import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");

const CHAMADORES = [
  "lib/campanhas/rodada.ts",
  "lib/prospecting/worker.ts",
  "lib/relogio/executar.ts",
  "app/api/v1/cron/agenda-reminder/route.ts",
  "app/api/v1/cron/kb-conversations-batch/route.ts",
] as const;

/** O anti-padrão que a issue #2015 quer ver fora dos chamadores. */
const PROIBIDOS = [/\bidsDeOrgsParadas\(/g, /\.not\("organization_id",\s*"in"/g, /<> all\(\$/g];

const EMBED_INNER = /organizations:organization_id!inner\(status\)/;
const FILTRO_NO_BANCO = /\.eq\("organizations\.status",\s*STATUS_OPERANTE\)/;
const EXIGIDO: Record<(typeof CHAMADORES)[number], RegExp[]> = {
  "lib/campanhas/rodada.ts": [EMBED_INNER, FILTRO_NO_BANCO, /\behOperante\(/],
  "lib/prospecting/worker.ts": [/fn_org_operante\(/],
  "lib/relogio/executar.ts": [EMBED_INNER, FILTRO_NO_BANCO, /\behOperante\(/],
  "app/api/v1/cron/agenda-reminder/route.ts": [EMBED_INNER, FILTRO_NO_BANCO, /\behOperante\(/],
  "app/api/v1/cron/kb-conversations-batch/route.ts": [EMBED_INNER, FILTRO_NO_BANCO, /\behOperante\(/],
};

function fonteDe(rel: string): string {
  return readFileSync(join(RAIZ, rel), "utf8");
}

describe("empresas paradas não viram lista de ids na URL", () => {
  it.each(CHAMADORES)("nenhuma varredura monta a lista de ids de org parada: %s", (rel) => {
    const fonte = fonteDe(rel);
    for (const proibido of PROIBIDOS) {
      expect(fonte.match(proibido), `${rel} não pode usar ${proibido}`).toBeNull();
    }
  });

  it.each(CHAMADORES)("filtra no banco (embed de status + ehOperante, ou fn_org_operante): %s", (rel) => {
    const fonte = fonteDe(rel);
    for (const exigido of EXIGIDO[rel]) {
      expect(fonte.match(exigido), `${rel} precisa de ${exigido}`).not.toBeNull();
    }
  });

  it("a régua continua exportando o par SQL (a lista de ids continua onde quem decide é o banco)", () => {
    const operante = fonteDe("lib/organizacao/operante.ts");
    expect(operante).toMatch(/export async function idsDeOrgsParadas/);
    expect(operante).toMatch(/export function statusDaOrgEmbutida/);
  });
});