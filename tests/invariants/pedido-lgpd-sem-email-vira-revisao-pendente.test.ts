import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ORG, lastLine, seedGov, sql } from "./gov-helpers";

const MIGRATION =
  "supabase/migrations/20261013000001_0651_pedido_lgpd_sem_email_vira_revisao_pendente.sql";
const MARCADOR_START = "-- ---- pedido de LGPD sem e-mail vira revisão pendente (migration 0651) ----";
const MARCADOR_NEXT = "\n-- ---- ";

const read = (relativo: string) => readFileSync(join(process.cwd(), relativo), "utf8");


function blockOf(text: string, origin: string): string {
  const start = text.indexOf("\ndo $$\n");
  const end = text.indexOf("\nend $$;", start);
  if (start < 0 || end < 0) throw new Error(`bloco do $$ não encontrado em ${origin}`);
  const block = text.slice(start + 1, end + "\nend $$;".length);
  if (!/lgpd_requests_status_check/.test(block) || !/'lgpd\.tenant_redacted'/.test(block)) {
    throw new Error(`bloco extraído de ${origin} está truncado (extração quebrada)`);
  }
  return block;
}

function blockOfAppendix(): string {
  const baseline = read("supabase/baseline.sql");
  const start = baseline.indexOf(MARCADOR_START);
  if (start < 0) throw new Error(`marcador ${MARCADOR_START} não encontrado em supabase/baseline.sql`);
  const end = baseline.indexOf(MARCADOR_NEXT, start + MARCADOR_START.length);
  return blockOf(end < 0 ? baseline.slice(start) : baseline.slice(start, end), "baseline.sql");
}


const ORG_ALHEIA = "06510000-0000-4000-8000-0000000000aa";
const P_WITHOUT_TRANSPORT = "06510000-1111-4000-8000-000000000001";
const P_WITHOUT_ADDRESS = "06510000-1111-4000-8000-000000000002";
const P_WITHOUT_PEGADA = "06510000-1111-4000-8000-000000000003";
const P_TENANT = "06510000-1111-4000-8000-000000000004";
const P_WITHOUT_PROOF = "06510000-1111-4000-8000-000000000005";
const P_PROOF_ALHEIA = "06510000-1111-4000-8000-000000000006";
const P_TESTE_CHECK = "06510000-1111-4000-8000-000000000007";

function order(id: string, type: string, scope = "contact"): string {
  return `insert into public.lgpd_requests
            (id, organization_id, request_type, source, status, attempts, due_at, scope)
          values ('${id}', '${GOV_ORG}', '${type}', 'manual', 'processing', 1, now() + interval '5 days', '${scope}');`;
}

function proof(id: string, action: string, metadata: object, org = GOV_ORG): string {
  return `insert into public.api_audit_log (organization_id, action, resource_type, resource_id, bypassed_rls, metadata)
          values ('${org}', '${action}', 'lgpd_request', '${id}', true, '${JSON.stringify(metadata)}'::jsonb);`;
}


function afterOfBackfill(): Record<string, { status: string; error_message: string | null; result: unknown; completed_at: string | null; cascaded_to: unknown }> {
  const output = sql(`
    begin;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG_ALHEIA}', 'org-alheia-0651', 'Org alheia 0651', 'Org alheia 0651');
    ${order(P_WITHOUT_TRANSPORT, "data_request")}
    ${proof(P_WITHOUT_TRANSPORT, "lgpd.export_generated", {
      sha256: "abc",
      signed_pades: false,
      warning: "email_not_configured",
      delivered_to_hash: "hash-do-titular",
    })}
    ${order(P_WITHOUT_ADDRESS, "data_request")}
    ${proof(P_WITHOUT_ADDRESS, "lgpd.export_generated", {
      sha256: "def",
      signed_pades: false,
      warning: "pades_key_missing",
      delivery: "pending_review_no_email",
    })}
    ${order(P_WITHOUT_PEGADA, "redact")}
    ${proof(P_WITHOUT_PEGADA, "lgpd.redact_no_local_footprint", { external_customer_id_present: true })}
    ${order(P_TENANT, "store_redact", "tenant")}
    ${proof(P_TENANT, "lgpd.tenant_redacted", {
      processed: 10,
      failed_count: 2,
      aggregate_counts: { contacts: 8 },
      callback_status: "not_implemented",
      attempts: 1,
      partial_failure: true,
    })}
    ${order(P_WITHOUT_PROOF, "data_request")}
    ${order(P_PROOF_ALHEIA, "data_request")}
    ${proof(P_PROOF_ALHEIA, "lgpd.export_generated", { sha256: "x", signed_pades: false, warning: "email_not_configured" }, ORG_ALHEIA)}
    ${blockOfAppendix()}
    select json_object_agg(id, json_build_object(
             'status', status, 'error_message', error_message, 'result', result,
             'completed_at', completed_at, 'cascaded_to', cascaded_to))
      from public.lgpd_requests where id::text like '06510000-1111-%';
    rollback;
  `);
  const row = output.split("\n").find((l) => l.trim().startsWith("{"));
  if (!row) throw new Error(`nenhum json na saída do psql: ${output}`);
  return JSON.parse(row);
}

beforeAll(() => {
  seedGov();
  sql(`delete from public.lgpd_requests where id::text like '06510000-1111-%';`);
});

describe("0651 — pending_review no CHECK de lgpd_requests", () => {
  it("1. CHECK accepts pending_review", () => {
    const output = sql(`
      begin;
      ${order(P_TESTE_CHECK, "data_request")}
      update public.lgpd_requests set status = 'pending_review' where id = '${P_TESTE_CHECK}';
      select status from public.lgpd_requests where id = '${P_TESTE_CHECK}';
      rollback;
    `);
    expect(output.split("\n").map((l) => l.trim())).toContain("pending_review");
  });

  it("2. and continues to refuse value outside the vocabulary", () => {
    expect(() =>
      sql(`
        begin;
        ${order(P_TESTE_CHECK, "data_request")}
        update public.lgpd_requests set status = 'em_revisao' where id = '${P_TESTE_CHECK}';
        rollback;
      `),
    ).toThrow(/lgpd_requests_status_check/);
    expect(lastLine(sql(`select count(*) from public.lgpd_requests where id = '${P_TESTE_CHECK}';`))).toBe("0");
  });

  it("3. the baseline block cures prisoners with proof and only them", () => {
    const r = afterOfBackfill();

    expect(r[P_WITHOUT_TRANSPORT]).toMatchObject({
      status: "pending_review",
      error_message: "email_not_configured",
      result: {
        pdf_path: `${GOV_ORG}/${P_WITHOUT_TRANSPORT}/report.pdf`,
        json_path: `${GOV_ORG}/${P_WITHOUT_TRANSPORT}/data.json`,
        sha256: "abc",
        signed_pades: false,
        warning: "pades_key_missing",
        delivered_to_hash: "hash-do-titular",
      },
    });
    expect(r[P_WITHOUT_ADDRESS]).toMatchObject({
      status: "pending_review",
      error_message: "no_delivery_email",
      result: { pdf_path: `${GOV_ORG}/${P_WITHOUT_ADDRESS}/report.pdf`, sha256: "def", warning: "pades_key_missing" },
    });
    expect(r[P_WITHOUT_ADDRESS]!.result).not.toHaveProperty("delivered_to_hash");
    expect(r[P_WITHOUT_PEGADA]).toMatchObject({
      status: "pending_review",
      error_message: "no_local_footprint",
      result: { reason: "no_local_footprint" },
    });
    expect(r[P_TENANT]).toMatchObject({
      status: "pending_review",
      error_message: "partial_failure",
      cascaded_to: { contacts: 8 },
      result: { scope: "tenant", processed: 10, failed_contacts_count: 2, organization_status: "redacted" },
    });
    expect(r[P_TENANT]!.completed_at).not.toBeNull();


    expect(r[P_WITHOUT_PROOF]).toMatchObject({ status: "processing", result: null });
    expect(r[P_PROOF_ALHEIA]).toMatchObject({ status: "processing", result: null });
  });

  it("4. migration and baseline appendix load the same block", () => {
    expect(blockOfAppendix()).toBe(blockOf(read(MIGRATION), MIGRATION));
  });
});
