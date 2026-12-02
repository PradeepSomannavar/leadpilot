import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { encerrarChamadoPelaPessoa } from "@/lib/agent-engine/agent/human-cases";

import { GOV_AGENT_A, GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";


const WITHOUTAVISOCONTACT = "cccccccc-3333-4000-8000-0000000000b1";
const WITHOUTAVISOCONVERSATION = "cccccccc-4444-4000-8000-0000000000b1";
const WITHOUTAVISOCONTACTNEIGHBOR = "cccccccc-3333-4000-8000-0000000000b2";
const WITHOUTAVISOCONVERSATIONNEIGHBOR = "cccccccc-4444-4000-8000-0000000000b2";
const WITHOUTAVISOCASONEIGHBOR = "cccccccc-7777-4000-8000-0000000000b1";
const WITHOUTAVISOAVISO = "cccccccc-8888-4000-8000-0000000000b1";
const WITHOUTAVISOAVISONEIGHBOR = "cccccccc-8888-4000-8000-0000000000b2";


const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.contacts (id, organization_id, display_name)
      values ('${WITHOUTAVISOCONTACT}', '${GOV_ORG}', 'Sem Aviso Invariant Contact'),
             ('${WITHOUTAVISOCONTACTNEIGHBOR}', '${GOV_ORG}', 'Sem Aviso Vizinha')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${WITHOUTAVISOCONVERSATION}', '${GOV_ORG}', '${WITHOUTAVISOCONTACT}', '${GOV_SESSION}', 'ai_handling'),
             ('${WITHOUTAVISOCONVERSATIONNEIGHBOR}', '${GOV_ORG}', '${WITHOUTAVISOCONTACTNEIGHBOR}', '${GOV_SESSION}', 'ai_handling')
      on conflict do nothing;
    -- Um caso VIZINHO (em OUTRA conversa) existe só para provar que o sino do
    -- outro caso não é tocado.
    insert into public.agent_cases (id, organization_id, conversation_id, title, summary, blocker, status)
      values ('${WITHOUTAVISOCASONEIGHBOR}', '${GOV_ORG}', '${WITHOUTAVISOCONVERSATIONNEIGHBOR}',
              'Caso vizinho do sino', 'resumo', 'bloqueio', 'awaiting_human')
      on conflict (id) do update set status = 'awaiting_human', closed_at = null;
  `);
  const { rows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from public.organizations where id = $1`,
    [GOV_ORG],
  );
  if (rows[0]?.n !== "1") {
    throw new Error(
      `o pool não está no mesmo banco que o helper psql (org de seed não encontrada na porta ${PORT})`,
    );
  }
});

afterAll(async () => {
  await pool.end();
});


async function openCalledLimpo(title: string): Promise<string> {
  await pool.query(
    `delete from agent_cases where organization_id = $1 and conversation_id = $2`,
    [GOV_ORG, WITHOUTAVISOCONVERSATION],
  );
  const { rows } = await pool.query<{ id: string }>(
    `insert into agent_cases (organization_id, conversation_id, title, summary, blocker)
       values ($1, $2, $3, 'resumo', 'bloqueio') returning id`,
    [GOV_ORG, WITHOUTAVISOCONVERSATION, title],
  );
  return rows[0]!.id;
}


async function openNotice(id: string, caseId: string, kind = "other"): Promise<void> {
  await pool.query(
    `insert into agent_inbox_items (id, organization_id, kind, severity, title, body, ref_kind, ref_id, status)
       values ($1, $2, $3, 'warn', 'A IA pediu ajuda à equipe', 'corpo', 'agent_case', $4, 'open')
     on conflict (id) do update set status = 'open', ref_id = excluded.ref_id`,
    [id, GOV_ORG, kind, caseId],
  );
}

async function statusOfNotice(id: string): Promise<{ status: string; resolved_at: string | null }> {
  const { rows } = await pool.query<{ status: string; resolved_at: string | null }>(
    `select status, resolved_at from agent_inbox_items where id = $1`,
    [id],
  );
  return rows[0] ?? { status: "(sumiu)", resolved_at: null };
}

async function jobsOfConversation(): Promise<Array<{ kind: string }>> {
  const { rows } = await pool.query<{ kind: string }>(
    `select kind from job_queue where organization_id = $1 and contact_id = $2`,
    [GOV_ORG, WITHOUTAVISOCONTACT],
  );
  return rows;
}

describe("close by person: cancelled, note, clear bell and NO job", () => {
  it("cancels, records the note with a human actor and leaves the queue empty", async () => {
    const caseId = await openCalledLimpo("Cliente comprou em outra loja");
    const NOTE = "o cliente comprou em outra loja e pediu para encerrar";

    expect(await encerrarChamadoPelaPessoa(pool, GOV_ORG, caseId, GOV_AGENT_A, NOTE)).toBe(true);

    const { rows: caseItem } = await pool.query<{ status: string; closed_at: string | null }>(
      `select status, closed_at from agent_cases where id = $1`,
      [caseId],
    );
    expect(caseItem[0]?.status).toBe("cancelled");
    expect(caseItem[0]?.closed_at).not.toBeNull();

    const { rows: events } = await pool.query<{
      kind: string;
      actor_kind: string;
      actor_user_id: string | null;
      human_action: string | null;
      body: string | null;
    }>(
      `select kind, actor_kind, actor_user_id, human_action, body
         from agent_case_events where case_id = $1 order by created_at, kind`,
      [caseId],
    );

    const closing = events.find((e) => e.kind === "cancelled");
    expect(closing, "não há evento 'cancelled' no caso").toBeDefined();
    expect(closing?.actor_kind).toBe("human");
    expect(closing?.actor_user_id).toBe(GOV_AGENT_A);
    expect(closing?.body).toBe(NOTE);

    expect(events.filter((e) => e.actor_kind === "agent")).toEqual([]);



    expect(await jobsOfConversation()).toEqual([]);
  });

  it("resolves the CASE bell warnings and does not ring another case's bell", async () => {
    const caseId = await openCalledLimpo("Sino do caso");
    await openNotice(WITHOUTAVISOAVISO, caseId);
    await openNotice(WITHOUTAVISOAVISONEIGHBOR, WITHOUTAVISOCASONEIGHBOR, "case_stale");

    expect(await encerrarChamadoPelaPessoa(pool, GOV_ORG, caseId, GOV_AGENT_A, "não precisa mais")).toBe(
      true,
    );

    const ofCase = await statusOfNotice(WITHOUTAVISOAVISO);
    expect(ofCase.status).toBe("resolved");
    expect(ofCase.resolved_at).not.toBeNull();


    const ofNeighbor = await statusOfNotice(WITHOUTAVISOAVISONEIGHBOR);
    expect(ofNeighbor.status).toBe("open");
    expect(ofNeighbor.resolved_at).toBeNull();


    const { rows } = await pool.query<{ status: string }>(
      `select status from agent_cases where id = $1`,
      [WITHOUTAVISOCASONEIGHBOR],
    );
    expect(rows[0]?.status).toBe("awaiting_human");
  });

  it("refuses case already closed without rewriting the outcome", async () => {
    const caseId = await openCalledLimpo("Duas vezes");
    await pool.query(`update agent_cases set status = 'resolved', closed_at = now() where id = $1`, [
      caseId,
    ]);

    expect(await encerrarChamadoPelaPessoa(pool, GOV_ORG, caseId, GOV_AGENT_A, "tarde demais")).toBe(
      false,
    );
    const { rows } = await pool.query<{ status: string }>(
      `select status from agent_cases where id = $1`,
      [caseId],
    );
    expect(rows[0]?.status).toBe("resolved");
    const { rows: events } = await pool.query<{ kind: string }>(
      `select kind from agent_case_events where case_id = $1 and kind = 'cancelled'`,
      [caseId],
    );
    expect(events).toEqual([]);
  });

  it("case of ANOTHER organization doesn't change anything", async () => {
    const caseId = await openCalledLimpo("Cross-org");
    const OTHER_ORG = "cccccccc-0000-4000-8000-0000000000f2";
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${OTHER_ORG}', 'gov-inv-sem-aviso', 'Org Vizinha', 'Vizinha')
        on conflict do nothing;
    `);

    expect(await encerrarChamadoPelaPessoa(pool, OTHER_ORG, caseId, GOV_AGENT_A, "vizinho")).toBe(
      false,
    );
    const { rows } = await pool.query<{ status: string }>(
      `select status from agent_cases where id = $1`,
      [caseId],
    );
    expect(rows[0]?.status).toBe("awaiting_human");
  });
});
