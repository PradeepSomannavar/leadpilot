import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  PREFIXO_DA_ESPERA,
  adiarAteORecarregar,
  avisarFaltaDeSaldo,
  encerrarAvisoDeFaltaDeSaldo,
  esperouPorSaldo,
  jaNaoHaOQueResponder,
} from "@/lib/agent-engine/queue/espera-de-saldo";
import { claimJobs, enqueueJob } from "@/lib/agent-engine/queue/queue";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG = "5a1d0000-0000-4000-8000-000000000001";
const OTHER_ORG = "5a1d0000-0000-4000-8000-000000000002";
const CONTACT = "5a1d0000-0000-4000-8000-000000000003";
const SESSION = "5a1d0000-0000-4000-8000-000000000004";
const CONVERSATION = "5a1d0000-0000-4000-8000-000000000005";
const CREDENTIAL = "5a1d0000-0000-4000-8000-000000000006";
const WITHOUTSALDO = Object.assign(
  new Error(
    "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
  ),
  { statusCode: 400 },
);

async function timePassou(jobId: string): Promise<void> {
  await pool.query("update job_queue set run_after = now() - interval '1 second' where id = $1", [jobId]);
}

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG, "org-espera-de-saldo"],
    [OTHER_ORG, "org-espera-de-saldo-outra"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name, locale)
       values ($1, $2, 'Org Espera de Saldo LTDA', 'Org Espera de Saldo', 'es')
       on conflict (id) do nothing`,
      [id, slug],
    );
  }
  await pool.query(
    `insert into contacts (id, organization_id, name, phone_number)
     values ($1, $2, 'Lead da Espera', '+5511900000001') on conflict (id) do nothing`,
    [CONTACT, ORG],
  );
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, 'espera-de-saldo', 'WORKING', '\\x00'::bytea) on conflict (id) do nothing`,
    [SESSION, ORG],
  );
  await pool.query(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
     values ($1, $2, $3, $4, 'open', false) on conflict (id) do nothing`,
    [CONVERSATION, ORG, CONTACT, SESSION],
  );
  await pool.query(
    `insert into ai_provider_credentials
       (id, organization_id, provider, label, api_key_encrypted, api_key_iv, api_key_tag, api_key_last4)
     values ($1, $2, 'anthropic', 'chave', '\\x00'::bytea, '\\x00'::bytea, '\\x00'::bytea, 'AAAA')
     on conflict (id) do nothing`,
    [CREDENTIAL, ORG],
  );
});

afterEach(async () => {
  await pool.query("delete from job_queue where organization_id = any($1)", [[ORG, OTHER_ORG]]);
  await pool.query("delete from agent_inbox_items where organization_id = any($1)", [[ORG, OTHER_ORG]]);
});

afterAll(async () => {
  await pool.query("delete from job_queue where organization_id = any($1)", [[ORG, OTHER_ORG]]);
  await pool.query("delete from agent_inbox_items where organization_id = any($1)", [[ORG, OTHER_ORG]]);
  await pool.query("delete from ai_provider_credentials where id = $1", [CREDENTIAL]);
  await pool.query("delete from conversations where id = $1", [CONVERSATION]);
  await pool.query("delete from channel_sessions where id = $1", [SESSION]);
  await pool.query("delete from contacts where id = $1", [CONTACT]);
  await pool.query("delete from organizations where id = any($1)", [[ORG, OTHER_ORG]]);
  await pool.end();
});

describe("the response waits for the recharge without wasting an attempt", () => {
  it("ten consecutive waits with max_attempts = 5 and the job is still alive, marked", async () => {
    const { job } = await enqueueJob(pool, ORG, {
      kind: "inbound_turn",
      leadId: CONTACT,
      payload: { conversation_id: CONVERSATION },
    });
    for (let i = 0; i < 10; i += 1) {
      const pego = (await claimJobs(pool, { workerId: "espera", maxConcurrency: 8 })).find((j) => j.id === job.id);
      expect(pego, `volta ${i + 1}: o claim tinha de pegar o job`).toBeDefined();
      if (i > 0) expect(esperouPorSaldo(pego!), `volta ${i + 1}: a marca sobrevive ao claim`).toBe(true);
      const returned = await adiarAteORecarregar(pool, pego!, "espera", WITHOUTSALDO, pego!.claim_acquired_at);
      expect(returned?.status, `volta ${i + 1}`).toBe("pending");
      expect(returned?.attempts, `volta ${i + 1}: a espera não gasta tentativa`).toBe(0);
      expect(returned?.last_error?.startsWith(PREFIXO_DA_ESPERA)).toBe(true);
      await timePassou(job.id);
    }
  });

  it("next attempt is ~2 min ahead, read from bank clock", async () => {
    const { job } = await enqueueJob(pool, ORG, { kind: "inbound_turn", leadId: CONTACT });
    const pego = (await claimJobs(pool, { workerId: "espera", maxConcurrency: 8 })).find((j) => j.id === job.id);
    expect(pego).toBeDefined();
    await adiarAteORecarregar(pool, pego!, "espera", WITHOUTSALDO, pego!.claim_acquired_at, Date.now());
    const { rows } = await pool.query<{ s: string }>(
      "select extract(epoch from (run_after - now()))::numeric(10,3) as s from job_queue where id = $1",
      [job.id],
    );
    expect(Number(rows[0]?.s)).toBeGreaterThan(115);
    expect(Number(rows[0]?.s)).toBeLessThanOrEqual(120);
  });
});

describe("the notice in the Central", () => {
  it("one only per organization, in English, indicating the credential — and closes when the balance returns", async () => {
    await avisarFaltaDeSaldo(pool, ORG, WITHOUTSALDO);
    await avisarFaltaDeSaldo(pool, ORG, WITHOUTSALDO);
    const { rows } = await pool.query(
      "select kind, severity, title, ref_kind, ref_id, status from agent_inbox_items where organization_id = $1",
      [ORG],
    );
    expect(rows).toEqual([
      {
        kind: "other",
        severity: "critical",
        title: "The AI is out of balance with the provider",
        ref_kind: "ai_provider_credential",
        ref_id: CREDENTIAL,
        status: "open",
      },
    ]);

    await avisarFaltaDeSaldo(pool, OTHER_ORG, WITHOUTSALDO);
    expect(await encerrarAvisoDeFaltaDeSaldo(pool, ORG)).toBe(1);
    const { rows: after } = await pool.query<{ organization_id: string; status: string }>(
      "select organization_id, status from agent_inbox_items where organization_id = any($1) order by organization_id",
      [[ORG, OTHER_ORG]],
    );

    expect(after).toEqual([
      { organization_id: ORG, status: "resolved" },
      { organization_id: OTHER_ORG, status: "open" },
    ]);
  });
});

describe("was the conversation already answered while the AI was waiting?", () => {
  const job = { kind: "inbound_turn" as const, organization_id: ORG, payload: { conversation_id: CONVERSATION } };

  it("the last word belongs to the customer → there is still something to answer", async () => {
    await pool.query(
      "update conversations set last_inbound_at = now(), last_outbound_at = now() - interval '5 minutes' where id = $1",
      [CONVERSATION],
    );
    expect(await jaNaoHaOQueResponder(pool, job)).toBe(false);
  });

  it("someone on our side spoke later → there is nothing to respond", async () => {
    await pool.query(
      "update conversations set last_inbound_at = now() - interval '5 minutes', last_outbound_at = now() where id = $1",
      [CONVERSATION],
    );
    expect(await jaNaoHaOQueResponder(pool, job)).toBe(true);
  });

  it("another organization's conversation does not account for this", async () => {
    expect(await jaNaoHaOQueResponder(pool, { ...job, organization_id: OTHER_ORG })).toBe(false);
  });
});
