import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_ADMIN,
  GOV_MANAGER,
  GOV_ORG,
  GOV_SESSION,
  GOV_VIEWER,
  countAs,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const AGENT_CONFIG = "eeeeeeee-1111-4000-8000-000000000001";
const CRED_CONFIG = "eeeeeeee-2222-4000-8000-000000000001";

function seedConfig(): void {
  sql(`
    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT_CONFIG}', '${GOV_ORG}', 'Agente Config', 'PROMPT ORIGINAL')
      on conflict do nothing;
    insert into public.ai_provider_credentials
      (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4)
      values ('${CRED_CONFIG}', '${GOV_ORG}', 'anthropic', 'Chave principal',
              '\\x01'::bytea, '\\x02'::bytea, '\\x03'::bytea, '9999')
      on conflict do nothing;
  `);
}


function canRead(userId: string, select: string): boolean {
  try {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${select}
    `);
    return true;
  } catch {
    return false;
  }
}

beforeAll(() => {
  seedGov();
  seedConfig();
});

describe("0150 — writing AI/channels config requires admin", () => {
  it("viewer does NOT rewrite the agent's system_prompt", () => {
    expect(
      writeCountAs(
        GOV_VIEWER,
        `update public.ai_agents set system_prompt = 'SEQUESTRADO' where id = '${AGENT_CONFIG}'`,
      ),
    ).toBe(0);
  });

  it("manager does NOT rewrite the system_prompt (the route asks for admin — the policy mirrors it)", () => {
    expect(
      writeCountAs(
        GOV_MANAGER,
        `update public.ai_agents set system_prompt = 'SEQUESTRADO' where id = '${AGENT_CONFIG}'`,
      ),
    ).toBe(0);
  });

  it("POSITIVE CONTROL: admin rewrites system_prompt", () => {
    expect(
      writeCountAs(
        GOV_ADMIN,
        `update public.ai_agents set system_prompt = 'TROCADO PELO ADMIN' where id = '${AGENT_CONFIG}'`,
      ),
    ).toBe(1);
  });

  it("POSITIVE CONTROL: viewer continues READING the agent (otherwise the screen breaks)", () => {
    expect(
      countAs(GOV_VIEWER, `select count(*) from public.ai_agents where id = '${AGENT_CONFIG}';`),
    ).toBe(1);
  });

  it("viewer DOES NOT take down the WhatsApp channel", () => {
    expect(
      writeCountAs(
        GOV_VIEWER,
        `update public.channel_sessions set status = 'STOPPED' where id = '${GOV_SESSION}'`,
      ),
    ).toBe(0);
  });

  it("POSITIVE CONTROL: admin changes the channel", () => {
    expect(
      writeCountAs(
        GOV_ADMIN,
        `update public.channel_sessions set status = 'STOPPED' where id = '${GOV_SESSION}'`,
      ),
    ).toBe(1);
  });

  it("POSITIVE CONTROL: viewer continues READING the channel", () => {
    expect(
      countAs(
        GOV_VIEWER,
        `select count(*) from public.channel_sessions where id = '${GOV_SESSION}';`,
      ),
    ).toBe(1);
  });
});

describe("0150 — the encrypted secret disappears from the browser surface", () => {
  it("viewer DOES NOT read api_key_encrypted", () => {
    expect(
      canRead(GOV_VIEWER, `select api_key_encrypted from public.ai_provider_credentials;`),
    ).toBe(false);
  });

  it("admin also does NOT read api_key_encrypted — no browser path needs it", () => {
    expect(
      canRead(GOV_ADMIN, `select api_key_encrypted from public.ai_provider_credentials;`),
    ).toBe(false);
  });

  it("neither iv nor tag come out together (the trio is what deciphers)", () => {
    expect(canRead(GOV_ADMIN, `select api_key_iv from public.ai_provider_credentials;`)).toBe(false);
    expect(canRead(GOV_ADMIN, `select api_key_tag from public.ai_provider_credentials;`)).toBe(
      false,
    );
  });

  it("POSITIVE CONTROL: the safe view remains readable (this is what the screen consumes)", () => {
    expect(
      canRead(GOV_ADMIN, `select count(*) from public.ai_provider_credentials_safe;`),
    ).toBe(true);
  });

  it("POSITIVE CONTROL: non-sensitive columns remain readable in the base table", () => {
    expect(
      canRead(GOV_ADMIN, `select provider, label, api_key_last4 from public.ai_provider_credentials;`),
    ).toBe(true);
  });

  it("POSITIVE CONTROL: the server (service_role) continues reading the base table", () => {
    const out = sql(`
      set role service_role;
      select count(*) >= 1 from public.ai_provider_credentials where id = '${CRED_CONFIG}';
    `);
    expect(out.trim().endsWith("t")).toBe(true);
  });
});

const DEBT_RBAC_KNOWN = new Set([
  "agent_cases", "agent_inbox_items", "ai_agent_runs",
  "ai_invocations",
  "before_send_traces", "channel_knobs", "channel_session_health", "channel_session_warmup",
  "contact_field_proposals", "contacts", "crm_lead_reactivations", "crm_lead_risk_states",
  "crm_lead_scores", "cron_jobs", "demanda_conversas", "demandas",
  "disclosure_template_pointers", "disclosure_template_versions",
  "flywheel_distiller_proposals", "flywheel_judge_verdicts",
  "followup_enrollments", "followup_flow_pointers",
  "idempotency_keys", "incidents", "job_queue", "judge_alignment_pool", "knowledge_searches",
  "lead_checkpoints", "lead_notes", "lead_state", "lead_state_transitions", "llm_calls",
  "meta_templates", "metrics", "nuvemshop_products", "orders", "org_memory_entries",
  "org_memory_pointers", "org_memory_versions", "organizations", "outbound_copies",
  "pacing_ledger",
  "phone_numbers", "playbook_pointers", "playbook_versions", "promise_table_pointers",
  "promise_table_versions", "reentry_knob_pointers", "reentry_knob_versions",
  "reentry_template_pointers", "reentry_template_versions", "send_ledger",
  "skill_activations", "skill_pointers", "skill_versions", "storage_redaction_queue",
  "user_recovery_codes",
]);

describe("0150 — RBAC debt does not grow", () => {
  it("the already corrected tables have a writing policy with fn_role_at_least", () => {
    const fixed = [
      "channel_sessions", "ai_agents", "ai_agent_versions", "ai_budgets",
      "ai_routers", "ai_router_members", "ai_purpose_bindings", "ai_provider_credentials",
      "ai_knowledge_sources", "ai_knowledge_versions", "ai_chunks", "ai_faq_items",


      "followup_enrollment_events", "followup_flow_versions",
    ];
    const withoutRole = sql(`
      select coalesce(string_agg(distinct tablename, ','), '') from pg_policies
       where schemaname = 'public'
         and tablename in (${fixed.map((t) => `'${t}'`).join(",")})
         and cmd = 'ALL'
         and (coalesce(qual, '') || coalesce(with_check, '')) not like '%role_at_least%';
    `);
    expect(withoutRole.trim()).toBe("");
  });

  it("no NEW table comes with ALL tenancy-only policy", () => {
    const current = sql(`
      select coalesce(string_agg(distinct tablename, ',' order by tablename), '') from pg_policies
       where schemaname = 'public'
         and cmd = 'ALL'
         and (coalesce(qual, '') || coalesce(with_check, '')) not like '%role_at_least%';
    `)
      .trim()
      .split(",")
      .filter(Boolean);

    const newValue = current.filter((t) => !DEBT_RBAC_KNOWN.has(t));
    expect(newValue).toEqual([]);
  });

  it("CONTROL: the allowlist does not store a table that no longer exists (otherwise it covers the future by accident)", () => {
    const existing = new Set(
      sql(
        `select coalesce(string_agg(distinct tablename, ','), '') from pg_policies where schemaname = 'public';`,
      )
        .trim()
        .split(",")
        .filter(Boolean),
    );
    const fantasmas = [...DEBT_RBAC_KNOWN].filter((t) => !existing.has(t));
    expect(fantasmas).toEqual([]);
  });
});
