import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

const CALLERS = [
  "lib/campaigns/rodada.ts",
  "lib/prospecting/worker.ts",
  "lib/relogio/executar.ts",
  "app/api/v1/cron/agenda-reminder/route.ts",
  "app/api/v1/cron/kb-conversations-batch/route.ts",
] as const;


const PROIBIDOS = [/\binactiveOrgIds\(/g, /\.not\("organization_id",\s*"in"/g, /<> all\(\$/g];

const EMBED_INNER = /organizations:organization_id!inner\(status\)/;
const FILTER_IN_DATABASE = /\.eq\("organizations\.status",\s*OPERATING_STATUS\)/;
const REQUIRED: Record<(typeof CALLERS)[number], RegExp[]> = {
  "lib/campaigns/rodada.ts": [EMBED_INNER, FILTER_IN_DATABASE, /\bisOperating\(/],
  "lib/prospecting/worker.ts": [/fn_org_operante\(/],
  "lib/relogio/executar.ts": [EMBED_INNER, FILTER_IN_DATABASE, /\bisOperating\(/],
  "app/api/v1/cron/agenda-reminder/route.ts": [EMBED_INNER, FILTER_IN_DATABASE, /\bisOperating\(/],
  "app/api/v1/cron/kb-conversations-batch/route.ts": [EMBED_INNER, FILTER_IN_DATABASE, /\bisOperating\(/],
};

function sourceOf(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("stopped companies did not see a list of ids in the URL", () => {
  it.each(CALLERS)("no scan assembles list of org ids stopped: %s", (rel) => {
    const source = sourceOf(rel);
    for (const prohibited of PROIBIDOS) {
      expect(source.match(prohibited), `${rel} não pode usar ${prohibited}`).toBeNull();
    }
  });

  it.each(CALLERS)("filters in the database (status embed + ehOperante, or fn_org_operante): %s", (rel) => {
    const source = sourceOf(rel);
    for (const required of REQUIRED[rel]) {
      expect(source.match(required), `${rel} precisa de ${required}`).not.toBeNull();
    }
  });

  it("the ruler continues exporting the SQL pair (the list of ids continues where the bank decides)", () => {
    const operante = sourceOf("lib/organization/operante.ts");
    expect(operante).toMatch(/export async function inactiveOrgIds/);
    expect(operante).toMatch(/export function embeddedOrgStatus/);
  });
});
