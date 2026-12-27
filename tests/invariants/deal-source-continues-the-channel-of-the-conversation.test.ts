import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

const P = "eeeeeeee-0531-4000-8000-";
const ORG = `${P}00000000000a`;
const ORG_B = `${P}00000000000b`;
const SESSIONA = `${P}0000000005a0`;
const SESSIONB = `${P}0000000005b0`;
const PIPELINEA = `${P}0000000001a0`;
const PIPELINEB = `${P}0000000001b0`;
const STAGEA = `${P}0000000002a0`;
const STAGEB = `${P}0000000002b0`;


const CASES = {
  instagram: { lead: `${P}0000000003a1`, org: ORG, canal: "instagram", source: "whatsapp", modulo: "canal.ingest" },
  whatsapp: { lead: `${P}0000000003a2`, org: ORG, canal: "whatsapp", source: "whatsapp", modulo: "canal.ingest" },
  anuncio: { lead: `${P}0000000003a3`, org: ORG, canal: "instagram", source: "meta_ads", modulo: "canal.ingest" },
  outroModulo: { lead: `${P}0000000003a4`, org: ORG, canal: "instagram", source: "whatsapp", modulo: "manual" },
  facebook: { lead: `${P}0000000003b1`, org: ORG_B, canal: "facebook", source: "whatsapp", modulo: "canal.ingest" },
} as const;


const LEAD_B_POINTS_TO = `${P}0000000003b2`;

const conversationOf = (lead: string): string => lead.replace(/0000000003(..)$/, "0000000004$1");
const contactOf = (lead: string): string => lead.replace(/0000000003(..)$/, "0000000006$1");

const CORRECTION = (() => {
  const file = readFileSync(
    "supabase/migrations/20261003170000_0531_origem_do_negocio_segue_o_canal_da_conversa.sql",
    "utf8",
  );
  return file.slice(file.indexOf("update public.crm_leads l"));
})();

const sourceOf = (lead: string): string =>
  sql(`select source from public.crm_leads where id = '${lead}';`);

function clear(): void {
  sql(`
    delete from public.crm_lead_activities where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.crm_leads where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.conversations where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.contacts where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.crm_stages where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.crm_pipelines where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.channel_sessions where organization_id in ('${ORG}', '${ORG_B}');
    delete from public.organizations where id in ('${ORG}', '${ORG_B}');
  `);
}

beforeAll(() => {
  clear();
  const session = (org: string) => (org === ORG ? SESSIONA : SESSIONB);
  const pipeline = (org: string) => (org === ORG ? PIPELINEA : PIPELINEB);
  const stage = (org: string) => (org === ORG ? STAGEA : STAGEB);

  let seed = `
    insert into public.organizations (id, slug, display_name, legal_name)
      values ('${ORG}', 'org-0531-a', 'Org A', 'Org A'),
             ('${ORG_B}', 'org-0531-b', 'Org B', 'Org B');
    insert into public.channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
      values ('${SESSIONA}', '${ORG}', 'sessao-0531-a', 'WORKING', '\\x00'::bytea),
             ('${SESSIONB}', '${ORG_B}', 'sessao-0531-b', 'WORKING', '\\x00'::bytea);
    insert into public.crm_pipelines (id, organization_id, name, slug)
      values ('${PIPELINEA}', '${ORG}', 'Funil', 'funil-0531-a'),
             ('${PIPELINEB}', '${ORG_B}', 'Funil', 'funil-0531-b');
    insert into public.crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${STAGEA}', '${ORG}', '${PIPELINEA}', 'Entrada', 'entrada', 1),
             ('${STAGEB}', '${ORG_B}', '${PIPELINEB}', 'Entrada', 'entrada', 1);
  `;
  for (const c of Object.values(CASES)) {
    seed += `
      insert into public.contacts (id, organization_id, display_name)
        values ('${contactOf(c.lead)}', '${c.org}', 'Contato');
      insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, is_group, channel)
        values ('${conversationOf(c.lead)}', '${c.org}', '${contactOf(c.lead)}', '${session(c.org)}', 'open', false, '${c.canal}');
      insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, source)
        values ('${c.lead}', '${c.org}', '${pipeline(c.org)}', '${stage(c.org)}', '${contactOf(c.lead)}', 'Negócio', '${c.source}');
      insert into public.crm_lead_activities (organization_id, lead_id, contact_id, source_module, source_id, type)
        values ('${c.org}', '${c.lead}', '${contactOf(c.lead)}', '${c.modulo}', '${conversationOf(c.lead)}', 'lead_created');
    `;
  }
  seed += `
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, source)
      values ('${LEAD_B_POINTS_TO}', '${ORG_B}', '${PIPELINEB}', '${STAGEB}', 'Negócio', 'whatsapp');
    insert into public.crm_lead_activities (organization_id, lead_id, source_module, source_id, type)
      values ('${ORG_B}', '${LEAD_B_POINTS_TO}', 'canal.ingest', '${conversationOf(CASES.instagram.lead)}', 'lead_created');
  `;
  sql(seed);
});

afterAll(() => {
  clear();
});

describe("correction of the origin of the business via the conversation channel (0531)", () => {
  it("Only change what was wrong, and don't cross the organization", () => {
    sql(CORRECTION);

    expect(sourceOf(CASES.instagram.lead), "Instagram continuou WhatsApp").toBe("instagram");
    expect(sourceOf(CASES.facebook.lead), "Facebook continuou WhatsApp").toBe("facebook");
    expect(sourceOf(CASES.whatsapp.lead), "o negócio do WhatsApp mudou").toBe("whatsapp");
    expect(sourceOf(CASES.anuncio.lead), "a origem de anúncio foi atropelada").toBe("meta_ads");
    expect(sourceOf(CASES.outroModulo.lead), "tocou negócio que não nasceu da conversa").toBe(
      "whatsapp",
    );
    expect(
      sourceOf(LEAD_B_POINTS_TO),
      "a correção casou a atividade de B com a conversa de A",
    ).toBe("whatsapp");
  });

  it("second run doesn't change anything — the baseline is reapplied in every update", () => {
    const all = [...Object.values(CASES).map((c) => c.lead), LEAD_B_POINTS_TO];
    const before = all.map(sourceOf);
    sql(CORRECTION);
    expect(all.map(sourceOf)).toEqual(before);
  });

  it("the baseline appendix brings the SAME correction — it is what reaches those who installed it", () => {
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const block = baseline.slice(baseline.lastIndexOf("(migration 0531)"));
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    expect(norm(block)).toContain(norm(CORRECTION));
  });
});
