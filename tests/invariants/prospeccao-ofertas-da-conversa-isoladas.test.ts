import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { McpContext } from "@/lib/mcp/types";
import { crmGetProspectingSiteAudit } from "@/lib/mcp/tools/prospeccao-site";
import { prospectingConversationContext } from "@/lib/prospecting/context";
import { pgComoSupabase } from "../pg-como-supabase";
import {
  COMPLEMENTO_SEM_SITE, COMPLEMENTO_TRES, criarFixtureDeOfertas, limparFixtureDeOfertas, mudarOfertas,
  type FixtureDeOfertas,
} from "../support/prospeccao-ofertas-fixture";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Esta prova exige o Postgres efêmero de test:db.");
const pool = new pg.Pool({
  host: "127.0.0.1", port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres", password: "postgres", database: "postgres", max: 2,
  statement_timeout: 5000,
});
const db = pgComoSupabase(pool);
const orgs = [randomUUID(), randomUUID()];
let a: FixtureDeOfertas;
let b: FixtureDeOfertas;

function context(org: string, contact: string, agent: string): McpContext {
  return {
    organizationId: org, contatoDoTurno: contact, role: "ai_operator",
    actor: { type: "ai_agent", id: agent, agent_id: agent, role: "ai_operator" },
    apiTokenId: randomUUID(), requestId: randomUUID(), supabase: db,
  };
}

beforeAll(async () => {
  for (const org of orgs) {
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Ofertas QA','Ofertas QA')",
      [org, `ofertas-qa-${org}`],
    );
  }
  a = await criarFixtureDeOfertas(pool, orgs[0]!);
  b = await criarFixtureDeOfertas(pool, orgs[1]!, ["automacao_n8n"]);
  await pool.query(
    "update prospecting_campaigns set config=jsonb_set(config,'{instruction}',to_jsonb($3::text)) where organization_id=$1 and id=$2",
    [b.org, b.campaign, "MARCADOR EXCLUSIVO B: confirmar informações sem copiar para outra empresa."],
  );
});

afterAll(async () => {
  try {
    if (a) await limparFixtureDeOfertas(pool, a);
    if (b) await limparFixtureDeOfertas(pool, b);

    for (const org of orgs) await pool.query("delete from organizations where id=$1", [org]);
  } finally {
    await pool.end();
  }
});

describe("real campaign offers in context and in the tool, with A/B organizations", () => {
  it("A receives his three offers, in order, and their complement; B receives only the offer itself", async () => {
    const direct = await crmGetProspectingSiteAudit.handler({}, context(a.org, a.contact, a.agent));
    const directB = await crmGetProspectingSiteAudit.handler({}, context(b.org, b.contact, b.agent));
    expect(direct).toMatchObject({
      disponivel: true,
      ofertas_da_campanha: ["Professional website", "Support automation (CRM)", "Automations and integrations (N8N)"],
      estrategia_de_abordagem: { complementar: COMPLEMENTO_TRES },
    });
    expect(directB).toMatchObject({
      disponivel: true,
      ofertas_da_campanha: ["Automations and integrations (N8N)"],
      estrategia_de_abordagem: { complementar: "Automations remove repetitive work, without replacing anyone on the team." },
    });
    const text = await prospectingConversationContext(pool, a.org, a.conversation);
    const textB = await prospectingConversationContext(pool, b.org, b.conversation);
    expect(text).toContain("em ordem: Site profissional; Automação do atendimento (CRM); Automações e integrações (N8N).");
    expect(text).not.toContain("MARCADOR EXCLUSIVO B");
    expect(textB).toContain("MARCADOR EXCLUSIVO B");
    expect(textB).toContain("em ordem: Automações e integrações (N8N).");
    expect(textB).not.toContain("Professional website");
  });

  it("A with contact or conversation with B does not read the neighboring campaign", async () => {
    expect(await crmGetProspectingSiteAudit.handler({}, context(a.org, b.contact, a.agent)))
      .toEqual({ disponivel: false, motivo: "sem_auditoria" });
    expect(await prospectingConversationContext(pool, a.org, b.conversation)).toBe("");

    expect(await crmGetProspectingSiteAudit.handler({}, context(a.org, a.contact, a.agent)))
      .toMatchObject({ disponivel: true });
    expect(await crmGetProspectingSiteAudit.handler({}, context(b.org, b.contact, b.agent)))
      .toMatchObject({ disponivel: true });
  });

  it("site-only has no complement and the selection without site does not get the site prefix", async () => {
    try {
      await mudarOfertas(pool, a, ["site"]);
      expect(await crmGetProspectingSiteAudit.handler({}, context(a.org, a.contact, a.agent)))
        .toMatchObject({ ofertas_da_campanha: ["Professional website"], estrategia_de_abordagem: { complementar: null } });
      await pool.query(
        "update prospecting_campaigns set config=config-'ofertas' where organization_id=$1 and id=$2",
        [a.org, a.campaign],
      );
      expect(await crmGetProspectingSiteAudit.handler({}, context(a.org, a.contact, a.agent)))
        .toMatchObject({ ofertas_da_campanha: ["Professional website"], estrategia_de_abordagem: { complementar: null } });
      expect(await prospectingConversationContext(pool, a.org, a.conversation))
        .not.toContain("What this campaign sells");
      await mudarOfertas(pool, a, ["automacao_crm", "automacao_n8n"]);
      expect(await crmGetProspectingSiteAudit.handler({}, context(a.org, a.contact, a.agent)))
        .toMatchObject({
          ofertas_da_campanha: ["Support automation (CRM)", "Automations and integrations (N8N)"],
          estrategia_de_abordagem: { complementar: COMPLEMENTO_SEM_SITE },
        });
    } finally {
      await mudarOfertas(pool, a, ["site", "automacao_crm", "automacao_n8n"]);
    }
  });
});
