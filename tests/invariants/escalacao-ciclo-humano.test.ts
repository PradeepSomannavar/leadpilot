import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  encerrarChamadoPeloAgente,
  openCase,
  registrarNotaDoAgente,
  resolveCaseFromHuman,
} from "@/lib/agent-engine/agent/human-cases";
import { isLeadInHandoff, performHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";

import {
  GOV_AGENT_A,
  GOV_ORG,
  GOV_PIPELINE,
  GOV_SESSION,
  GOV_STAGE,
  seedGov,
  sql,
} from "./gov-helpers";


const OTHER_ORG = "cccccccc-0000-4000-8000-0000000000f1";

const ESCCONTACT = "cccccccc-3333-4000-8000-0000000000e1";
const ESCCONVERSATION = "cccccccc-4444-4000-8000-0000000000e1";
const ESC_DEAL = "cccccccc-6666-4000-8000-0000000000e1";


const PORT = process.env.TEST_DB_PORT ?? "54329";
const pool = new pg.Pool({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});


const logMudo = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Parameters<typeof performHumanHandoff>[2]["log"];

beforeAll(async () => {
  seedGov();
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${OTHER_ORG}', 'gov-inv-vizinha', 'Org Vizinha', 'Vizinha')
      on conflict do nothing;
    insert into public.contacts (id, organization_id, display_name)
      values ('${ESCCONTACT}', '${GOV_ORG}', 'Escalacao Invariant Contact')
      on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${ESCCONVERSATION}', '${GOV_ORG}', '${ESCCONTACT}', '${GOV_SESSION}', 'ai_handling')
      on conflict do nothing;
    -- Um negócio ABERTO ligado a este contato: sem ele a atividade da passagem
    -- não tem onde pousar e o teste da timeline passaria por vacuidade.
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, status)
      values ('${ESC_DEAL}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', '${ESCCONTACT}', 'Negocio da escalacao', 'open')
      on conflict do nothing;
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
    [GOV_ORG, ESCCONVERSATION],
  );
  const res = await openCase(
    pool,
    { tenantId: GOV_ORG, conversationId: ESCCONVERSATION },
    { title: title, summary: "resumo", blocker: "bloqueio" },
  );
  if (!res.ok) throw new Error(`openCase falhou: ${res.error.code}`);
  return res.caseId;
}

async function stateOfCalled(caseId: string): Promise<string> {
  const { rows } = await pool.query<{ status: string }>(
    `select status from agent_cases where id = $1`,
    [caseId],
  );
  return rows[0]?.status ?? "(sumiu)";
}

async function eventsOfCalled(
  caseId: string,
): Promise<Array<{ kind: string; actor_kind: string; body: string | null }>> {
  const { rows } = await pool.query<{ kind: string; actor_kind: string; body: string | null }>(
    `select kind, actor_kind, body from agent_case_events where case_id = $1 order by created_at, kind`,
    [caseId],
  );
  return rows;
}

describe("return service: the three locks", () => {
  async function stateOfConversation() {
    const { rows } = await pool.query<{
      force_human: boolean;
      bot_silenced_until: string | null;
      assignee_kind: string | null;
    }>(
      `select c.force_human, v.bot_silenced_until, v.assignee_kind
         from conversations v join contacts c on c.id = v.contact_id
        where v.id = $1`,
      [ESCCONVERSATION],
    );
    return rows[0]!;
  }

  it("the transition to human connects force_human and silence — and the royal guard accuses", async () => {
    await performHumanHandoff(
      pool,
      { tenantId: GOV_ORG, leadId: ESCCONTACT, conversationId: ESCCONVERSATION },
      { reason: "requested_human", conversationSummary: "resumo da conversa", log: logMudo },
    );

    const before = await stateOfConversation();
    expect(before.force_human).toBe(true);
    expect(before.bot_silenced_until).not.toBeNull();
    expect(await isLeadInHandoff(pool, GOV_ORG, ESCCONTACT)).toBe(true);
  });

  it("IDA also appears on the timeline — not just the CRM path", async () => {
    const { rows } = await pool.query<{ reason: string; actor_kind: string }>(
      `select a.reason, a.actor_kind
         from crm_lead_activities a
         join crm_leads l on l.id = a.lead_id
        where a.organization_id = $1 and l.contact_id = $2 and a.type = 'handoff_triggered'`,
      [GOV_ORG, ESCCONTACT],
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.reason).toBe("Atendimento passado para uma pessoa");


    expect(rows[0]!.reason).not.toContain("requested_human");
  });

  it("release ONLY silence leaves the agent dead — the defect the route had", async () => {

    await pool.query(
      `update conversations set bot_silenced_until = null where organization_id = $1 and id = $2`,
      [GOV_ORG, ESCCONVERSATION],
    );
    expect(
      await isLeadInHandoff(pool, GOV_ORG, ESCCONTACT),
      "com force_human ainda ligado o turno é NO-OP e todo envio é vetado — a rota respondia sucesso mesmo assim",
    ).toBe(true);
  });

  it("dropping force_human together returns real service", async () => {
    await pool.query(`update contacts set force_human = false where organization_id = $1 and id = $2`, [
      GOV_ORG,
      ESCCONTACT,
    ]);
    expect(await isLeadInHandoff(pool, GOV_ORG, ESCCONTACT)).toBe(false);
  });

  it("the shipping guard reads the same column — without releasing it, nothing comes out", async () => {

    const stopped = async () => {
      const { rows } = await pool.query<{ stopped: boolean }>(
        "select (is_blocked or force_human or is_personal) as stopped from contacts where organization_id = $1 and id = $2",
        [GOV_ORG, ESCCONTACT],
      );
      return rows[0]!.stopped;
    };
    expect(await stopped()).toBe(false);
    await pool.query(`update contacts set force_human = true where id = $1`, [ESCCONTACT]);
    expect(await stopped()).toBe(true);
    await pool.query(`update contacts set force_human = false where id = $1`, [ESCCONTACT]);
  });

  it("assignee_kind='ai' requires conversation without a human owner (CHECK protects the return)", async () => {
    await expect(
      pool.query(
        `update conversations set assigned_to_user_id = $2, assignee_kind = 'ai' where id = $1`,
        [ESCCONVERSATION, GOV_AGENT_A],
      ),
    ).rejects.toThrow(/assignee_kind_coherence/);

    await pool.query(
      `update conversations set assigned_to_user_id = null, assignee_kind = 'ai' where id = $1`,
      [ESCCONVERSATION],
    );
    expect((await stateOfConversation()).assignee_kind).toBe("ai");
  });

  it("the resumption checkpoint accepts null job_id — it is not born from a shift", async () => {


    const { rowCount } = await pool.query(
      `insert into lead_checkpoints (organization_id, contact_id, job_id, rolling_summary)
       values ($1, $2, null, 'resumo da retomada')`,
      [GOV_ORG, ESCCONTACT],
    );
    expect(rowCount).toBe(1);
  });
});

describe("the agent logging and closing a call", () => {
  it("bank CHECK accepts 'agent_noted' (migration 0100)", () => {
    const def = sql(
      `select pg_get_constraintdef(oid) from pg_constraint where conname = 'agent_case_events_kind_check';`,
    );
    expect(def).toContain("agent_noted");
  });

  it("registers in the so-called ABERTO, as an agent — never as a person", async () => {
    const caseId = await openCalledLimpo("Registrar no aberto");
    expect(await registrarNotaDoAgente(pool, GOV_ORG, caseId, "o cliente aceitou 12%")).toBe(true);

    const events = await eventsOfCalled(caseId);
    const note = events.find((e) => e.kind === "agent_noted");
    expect(note).toBeDefined();
    expect(note?.actor_kind).toBe("agent");
    expect(note?.body).toBe("o cliente aceitou 12%");

    expect(events.filter((e) => e.actor_kind === "human")).toEqual([]);
  });

  it("called CLOSED refuses registration instead of silently accepting", async () => {
    const caseId = await openCalledLimpo("Registrar no fechado");
    expect(await resolveCaseFromHuman(pool, GOV_ORG, caseId, GOV_AGENT_A, "resolvido")).toBe(true);

    expect(await registrarNotaDoAgente(pool, GOV_ORG, caseId, "tarde demais")).toBe(false);
    expect(await eventsOfCalled(caseId)).not.toContainEqual(
      expect.objectContaining({ body: "tarde demais" }),
    );
  });

  it("called from ANOTHER organization is invisible to the registry", async () => {
    const caseId = await openCalledLimpo("Registrar cross-org");
    expect(await registrarNotaDoAgente(pool, OTHER_ORG, caseId, "vizinho bisbilhotando")).toBe(
      false,
    );
  });

  it("close as 'resolved' closes the ticket and leaves the outcome written", async () => {
    const caseId = await openCalledLimpo("Encerrar resolvido");
    expect(
      await encerrarChamadoPeloAgente(pool, GOV_ORG, caseId, {
        desfecho: "resolvido",
        nota: "desconto aprovado e comunicado",
      }),
    ).toBe(true);

    expect(await stateOfCalled(caseId)).toBe("resolved");
    const events = await eventsOfCalled(caseId);
    expect(events.map((e) => e.kind).sort()).toEqual(["agent_noted", "opened", "resolved"]);
    expect(events.find((e) => e.kind === "resolved")?.actor_kind).toBe("agent");
    expect(events.find((e) => e.kind === "agent_noted")?.body).toBe(
      "desconto aprovado e comunicado",
    );
  });

  it("close as 'no_necessity' cancels — doesn't pretend that someone solved it", async () => {
    const caseId = await openCalledLimpo("Encerrar sem necessidade");
    expect(
      await encerrarChamadoPeloAgente(pool, GOV_ORG, caseId, {
        desfecho: "sem_necessidade",
        nota: "o cliente desistiu",
      }),
    ).toBe(true);
    expect(await stateOfCalled(caseId)).toBe("cancelled");
  });

  it("also close what was waiting for the customer — otherwise the call remains immortal", async () => {
    const caseId = await openCalledLimpo("Encerrar awaiting_lead");
    await pool.query(`update agent_cases set status = 'awaiting_lead' where id = $1`, [caseId]);
    expect(
      await encerrarChamadoPeloAgente(pool, GOV_ORG, caseId, {
        desfecho: "resolvido",
        nota: "o lead respondeu sozinho",
      }),
    ).toBe(true);
    expect(await stateOfCalled(caseId)).toBe("resolved");
  });

  it("ending twice does not rewrite the outcome", async () => {
    const caseId = await openCalledLimpo("Encerrar duas vezes");
    await encerrarChamadoPeloAgente(pool, GOV_ORG, caseId, {
      desfecho: "resolvido",
      nota: "primeira",
    });
    expect(
      await encerrarChamadoPeloAgente(pool, GOV_ORG, caseId, {
        desfecho: "sem_necessidade",
        nota: "segunda",
      }),
    ).toBe(false);
    expect(await stateOfCalled(caseId)).toBe("resolved");
  });

  it("closing a call from ANOTHER organization doesn't change anything", async () => {
    const caseId = await openCalledLimpo("Encerrar cross-org");
    expect(
      await encerrarChamadoPeloAgente(pool, OTHER_ORG, caseId, {
        desfecho: "resolvido",
        nota: "vizinho fechando o que não é dele",
      }),
    ).toBe(false);
    expect(await stateOfCalled(caseId)).toBe("awaiting_human");
  });
});
