import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

import type { McpContext } from "@/lib/mcp/types";
import { crmGetProspectingSiteAudit } from "@/lib/mcp/tools/prospeccao-site";

import { pgComoSupabase } from "../pg-como-supabase";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: "postgres",
  database: "postgres",
});
const db = pgComoSupabase(pool);
afterAll(() => pool.end());

function siteRecorded(classValue: string) {
  return {
    ver: 1,
    classe: classValue,

    problemas: classValue === "fora-do-ar" ? ["dns-morto"] : [],
    checklist: { tem: [], falta: [] },
    final_url: null,
    http_status: null,
    tempo_ms: 0,
    conteudo_resumo: null,
    pagespeed: null,
    verificado_em: "2026-10-03T10:00:00.000Z",
    provisorio: false,
    tentativas: 0,
  };
}

async function organizationWithCandidate(classValue: string) {
  const org = randomUUID();
  const contact = randomUUID();
  const campaign = randomUUID();
  await pool.query(
    "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Análise','Análise')",
    [org, `site-${org.slice(0, 8)}`],
  );
  await pool.query(
    "insert into contacts(id,organization_id,name,phone_number) values($1,$2,'Contato',$3)",
    [contact, org, `+55119${Math.floor(10000000 + Math.random() * 89999999)}`],
  );
  await pool.query(
    "insert into prospecting_campaigns(id,organization_id,request_id,name,search,config,status) values($1,$2,$3,'c',$4,'{}','paused')",
    [campaign, org, randomUUID(), JSON.stringify({ niche: "Clínicas" })],
  );
  await pool.query(
    `insert into prospecting_candidates(id,organization_id,campaign_id,place_id,data,status,contact_id)
     values($1,$2,$3,$4,$5,'sent',$6)`,
    [
      randomUUID(),
      org,
      campaign,
      `place-${org.slice(0, 8)}`,
      JSON.stringify({ name: "Business", website: "https://x.com.br", site: siteRecorded(classValue) }),
      contact,
    ],
  );
  return { org, contato: contact };
}

function ctxOf(org: string, contactOfShift: string): McpContext {
  return {
    organizationId: org,
    contatoDoTurno: contactOfShift,
    supabase: db,
  } as unknown as McpContext;
}

describe("crm_get_prospecting_site_audit — isolation between organizations", () => {
  it("organization A, with B's contact forged on shift, does not read B's audit", async () => {
    const a = await organizationWithCandidate("sem-site");
    const b = await organizationWithCandidate("fora-do-ar");

    const r = await crmGetProspectingSiteAudit.handler({}, ctxOf(a.org, b.contato));



    expect(r).toEqual({ disponivel: false, motivo: "sem_auditoria" });
  });

  it("control: the organization itself reads your audit (the case is not empty)", async () => {
    const a = await organizationWithCandidate("sem-site");
    const r = await crmGetProspectingSiteAudit.handler({}, ctxOf(a.org, a.contato));
    expect(r).toMatchObject({ disponivel: true, classe_do_site: "sem-site" });
  });

  it("control: B reads B's audit, with its type", async () => {
    const b = await organizationWithCandidate("fora-do-ar");
    const r = await crmGetProspectingSiteAudit.handler({}, ctxOf(b.org, b.contato));
    expect(r).toMatchObject({ disponivel: true, tipo_do_site: "Website down" });
  });
});
