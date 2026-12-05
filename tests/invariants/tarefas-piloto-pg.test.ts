import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";

import { createPort } from "@/lib/db";
import { registraAtividadeDaTarefa } from "@/lib/tarefas/atividade";
import { criarTarefaInterna } from "@/lib/tarefas/criar-tarefa";
import { conferirDemanda } from "@/lib/tarefas/demanda";
import { aplicarPlanoDeTarefas } from "@/lib/tarefas/plano";
import { conferirResponsavel } from "@/lib/tarefas/responsavel";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushAoUsuario: vi.fn(async () => undefined),
}));

if (!process.env.TEST_DB_PORT) throw new Error("TEST_DB_PORT ausente — execute pnpm test:db");

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 4,
});


const db = createPort(pool);

afterAll(async () => {
  await pool.end();
});


const ORG = "e3715000-0000-4000-8000-00000000000a";
const ORG_B = "e3715000-0000-4000-8000-00000000000b";

const OWNER = "e3715000-0000-4000-8000-000000000101";
const VIEWER = "e3715000-0000-4000-8000-000000000102";
const REPEALED = "e3715000-0000-4000-8000-000000000103";
const USER_B = "e3715000-0000-4000-8000-000000000201";

const PIPELINE = "e3715000-0000-4000-8000-000000000301";
const STAGE = "e3715000-0000-4000-8000-000000000302";
const PIPELINE_B = "e3715000-0000-4000-8000-000000000311";
const STAGE_B = "e3715000-0000-4000-8000-000000000312";

const CONTACT = "e3715000-0000-4000-8000-000000000401";
const CONTACT_WITHOUT_NAME = "e3715000-0000-4000-8000-000000000402";
const CONTACT_B = "e3715000-0000-4000-8000-000000000403";

const LEAD = "e3715000-0000-4000-8000-000000000501";
const LEAD_WITHOUT_OWNER = "e3715000-0000-4000-8000-000000000502";
const LEAD_WITHOUT_NAME = "e3715000-0000-4000-8000-000000000503";
const LEAD_B = "e3715000-0000-4000-8000-000000000504";

const REQUEST_OPEN = "e3715000-0000-4000-8000-000000000601";
const REQUEST_CLOSED = "e3715000-0000-4000-8000-000000000602";
const REQUEST_B = "e3715000-0000-4000-8000-000000000603";

const OTHER = "e3715000-0000-4000-8000-000000000701";

const NOW = new Date("2026-10-01T12:00:00.000Z");

const PLAN_3_STEPS = {
  id: "plano-proposta-enviada",
  nome: "Sent proposal",
  passos: [
    {
      ordem: 1,
      titulo: "Agradecer a proposta de {{lead.title}}",
      vence_em_dias: 0,
      prioridade: "high",
      atribuir_a: "dono_do_lead",
    },
    {
      ordem: 2,
      titulo: "Ligar para conferir o recebimento",
      vence_em_dias: 2,
      prioridade: "medium",
      atribuir_a: "dono_do_lead",
    },
    {
      ordem: 3,
      titulo: "Enviar o caso de sucesso",
      vence_em_dias: 5,
      prioridade: "low",
      atribuir_a: { usuario_id: OTHER },
    },
  ],
};


const PLAN_WITH_OWNER_AFTER = {
  id: "plano-dono-depois",
  nome: "Do designado ao dono",
  passos: [
    {
      ordem: 1,
      titulo: "Passo de quem já está designado",
      vence_em_dias: 0,
      atribuir_a: { usuario_id: OTHER },
    },
    {
      ordem: 2,
      titulo: "Passo do dono do negócio",
      vence_em_dias: 1,
      atribuir_a: "dono_do_lead",
    },
  ],
};


const PLAN_TITULO_EMPTY = {
  id: "plano-titulo-vazio",
  nome: "Título que depende do contato",
  passos: [
    { ordem: 1, titulo: "Confirmar o contato", vence_em_dias: 0, atribuir_a: "dono_do_lead" },
    { ordem: 2, titulo: "{{contact.name}}", vence_em_dias: 1, atribuir_a: "dono_do_lead" },
  ],
};

const SETTINGS = { task_plans: [PLAN_3_STEPS, PLAN_WITH_OWNER_AFTER, PLAN_TITULO_EMPTY] };

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, settings)
     values ($1, $2, 'Org A do piloto', 'Org A', $3),
            ($4, $5, 'Org B do piloto', 'Org B', $3)`,
    [ORG, "piloto-3715-a", SETTINGS, ORG_B, "piloto-3715-b"],
  );

  await pool.query(
    `insert into auth.users (id, email) values
       ($1, 'piloto-3715-dono@invariant.test'),
       ($2, 'piloto-3715-viewer@invariant.test'),
       ($3, 'piloto-3715-revogado@invariant.test'),
       ($4, 'piloto-3715-b@invariant.test'),
       ($5, 'piloto-3715-outro@invariant.test')`,
    [OWNER, VIEWER, REPEALED, USER_B, OTHER],
  );

  await pool.query(
    `insert into user_organizations (user_id, organization_id, role, accepted_at, revoked_at) values
       ($1, $2, 'manager', now(), null),
       ($3, $2, 'viewer',  now(), null),
       ($4, $2, 'agent',   now(), now()),
       ($5, $6, 'manager', now(), null)`,
    [OWNER, ORG, VIEWER, REPEALED, USER_B, ORG_B],
  );

  await pool.query(
    `insert into crm_pipelines (id, organization_id, name, slug) values
       ($1, $2, 'Funil A', 'piloto-3715-a'),
       ($3, $4, 'Funil B', 'piloto-3715-b')`,
    [PIPELINE, ORG, PIPELINE_B, ORG_B],
  );

  await pool.query(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values
       ($1, $2, $3, 'Entrada', 'entrada-a', 1000),
       ($4, $5, $6, 'Entrada', 'entrada-b', 1000)`,
    [STAGE, ORG, PIPELINE, STAGE_B, ORG_B, PIPELINE_B],
  );

  await pool.query(
    `insert into contacts (id, organization_id, name, display_name) values
       ($1, $2, 'Ana Souza', null),
       ($3, $2, null, null),
       ($4, $5, 'Cliente B', null)`,
    [CONTACT, ORG, CONTACT_WITHOUT_NAME, CONTACT_B, ORG_B],
  );

  await pool.query(
    `insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, owner_user_id) values
       ($1,  $2, $3, $4, $5,  'Renovação do contrato', $6),
       ($7,  $2, $3, $4, $5,  'Negócio sem dono',       null),
       ($8,  $2, $3, $4, $9,  'Negócio sem nome',       $6),
       ($10, $11, $12, $13, $14, 'Negócio da B',        $15)`,
    [
      LEAD,
      ORG,
      PIPELINE,
      STAGE,
      CONTACT,
      OWNER,
      LEAD_WITHOUT_OWNER,
      LEAD_WITHOUT_NAME,
      CONTACT_WITHOUT_NAME,
      LEAD_B,
      ORG_B,
      PIPELINE_B,
      STAGE_B,
      CONTACT_B,
      USER_B,
    ],
  );

  await pool.query(
    `insert into demandas (id, organization_id, contact_id, lead_id, origem, estado, desfecho, fechada_em) values
       ($1, $2, $3, $4, 'manual', 'aberta',    null,       null),
       ($5, $2, $3, $4, 'manual', 'encerrada', 'resolvida', now()),
       ($6, $7, $8, $9, 'manual', 'aberta',    null,       null)`,
    [
      REQUEST_OPEN,
      ORG,
      CONTACT,
      LEAD,
      REQUEST_CLOSED,
      REQUEST_B,
      ORG_B,
      CONTACT_B,
      LEAD_B,
    ],
  );
});

async function tasksOf(orgId: string) {
  const { rows } = await pool.query(
    `select id, organization_id, title, status, priority, lead_id, contact_id, assigned_to, due_date
       from crm_tasks
      where organization_id = $1
      order by created_at asc`,
    [orgId],
  );
  return rows as Array<Record<string, unknown>>;
}

async function activitiesOf(leadId: string, type?: string) {
  const { rows } = await pool.query(
    `select type, actor_kind, source_module, source_id, reason, payload, organization_id
       from crm_lead_activities
      where lead_id = $1 and ($2::text is null or type = $2)`,
    [leadId, type ?? null],
  );
  return rows as Array<Record<string, unknown>>;
}

describe("createInternalTask saves the task and the feedback loop", () => {
  it("⭐ INSERT in crm_tasks + line in crm_lead_activities (actor system, same business)", async () => {
    const result = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Call {{contact.name}} about {{lead.title}}",
      venceEmDias: 1,
      atribuirA: "dono_do_lead",
      prioridade: "high",
      leadId: LEAD,
      origem: "automation:regra-1",
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const task = (await tasksOf(ORG)).find((t) => t.id === result.tarefa_id);
    expect(task).toMatchObject({
      title: "Ligar para Ana Souza sobre Renovação do contrato",
      status: "pending",
      priority: "high",
      lead_id: LEAD,
      contact_id: CONTACT,
      assigned_to: OWNER,
    });
    expect(new Date(String(task?.due_date)).toISOString()).toBe(
      new Date(NOW.getTime() + 86_400_000).toISOString(),
    );

    const activities = await activitiesOf(LEAD, "task_created");
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      actor_kind: "system",
      source_module: "tarefas",
      source_id: result.tarefa_id,
      reason: "Ligar para Ana Souza sobre Renovação do contrato",
      organization_id: ORG,
    });


    expect(activities[0]?.payload).toMatchObject({ priority: "high" });
  });

  it("loose task (no business) only records in crm_tasks — lead_id is not null in the timeline", async () => {
    const before = (await activitiesOf(LEAD, "task_created")).length;

    const result = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Revisar os textos do agente",
      venceEmDias: 2,
      atribuirA: { usuario_id: OWNER },
      prioridade: "low",
      contactId: CONTACT,
      origem: "followup:internal_task",
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const task = (await tasksOf(ORG)).find((t) => t.id === result.tarefa_id);
      expect(task).toMatchObject({ lead_id: null, contact_id: CONTACT, assigned_to: OWNER });
    }
    expect((await activitiesOf(LEAD, "task_created")).length).toBe(before);
  });

  it("without business and without contact the bank is not touched: refuses `sem_alvo`", async () => {
    const result = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Sem alvo",
      venceEmDias: 0,
      atribuirA: { usuario_id: OWNER },
      prioridade: "low",
      origem: "automation:regra-x",
      agora: NOW,
    });

    expect(result).toEqual({ ok: false, codigo: "sem_alvo" });
  });
});

describe("applyPlanoDeTasks — order, deadline and idempotence over SQL", () => {
  it("⭐ creates the 3 tasks in the declared order, with a relative deadline and the application brand", async () => {
    const result = await aplicarPlanoDeTarefas(db, {
      organizationId: ORG,
      leadId: LEAD,
      planoId: PLAN_3_STEPS.id,
      origem: "automation:regra-1",
      agora: NOW,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.ja_aplicado).toBe(false);
    expect(result.tarefa_ids).toHaveLength(3);

    const tasks = (await tasksOf(ORG)).filter((t) => t.id !== undefined);
    const ofPlan = tasks.filter((t) =>
      (result.tarefa_ids as string[]).includes(String(t.id)),
    );
    expect(ofPlan.map((t) => t.title)).toEqual([
      "Agradecer a proposta de Renovação do contrato",
      "Ligar para conferir o recebimento",
      "Enviar o caso de sucesso",
    ]);
    expect(ofPlan.map((t) => t.priority)).toEqual(["high", "medium", "low"]);
    expect(ofPlan.map((t) => t.assigned_to)).toEqual([OWNER, OWNER, OTHER]);
    expect(
      ofPlan.map((t) => new Date(String(t.due_date)).toISOString()),
      "o prazo é relativo a `agora`: 0, 2 e 5 dias",
    ).toEqual([
      NOW.toISOString(),
      new Date(NOW.getTime() + 2 * 86_400_000).toISOString(),
      new Date(NOW.getTime() + 5 * 86_400_000).toISOString(),
    ]);

    const brands = await activitiesOf(LEAD, "task_plan_applied");
    expect(brands).toHaveLength(1);
    expect(brands[0]?.payload).toMatchObject({
      plano_id: PLAN_3_STEPS.id,
      passos: 3,
    });
  });

  it("⭐ reapplying the same plan in the same business does not duplicate", async () => {
    const before = (await tasksOf(ORG)).length;

    const result = await aplicarPlanoDeTarefas(db, {
      organizationId: ORG,
      leadId: LEAD,
      planoId: PLAN_3_STEPS.id,
      origem: "automation:regra-1",
      agora: NOW,
    });

    expect(result).toEqual({ ok: true, ja_aplicado: true, tarefa_ids: [] });
    expect((await tasksOf(ORG)).length).toBe(before);
    expect(await activitiesOf(LEAD, "task_plan_applied")).toHaveLength(1);
  });

  it("unknown plan is refusal to configure and does not write anything", async () => {
    const before = (await tasksOf(ORG)).length;

    const result = await aplicarPlanoDeTarefas(db, {
      organizationId: ORG,
      leadId: LEAD,
      planoId: "nao-existe",
      origem: "automation:regra-1",
      agora: NOW,
    });

    expect(result).toEqual({ ok: false, codigo: "plano_nao_encontrado" });
    expect((await tasksOf(ORG)).length).toBe(before);
  });

  it("⭐ `sem_dono` in the middle of the plan refuses BEFORE the first INSERT — 2 applications, 0 tasks", async () => {
    const before = (await tasksOf(ORG)).length;
    const order = {
      organizationId: ORG,
      leadId: LEAD_WITHOUT_OWNER,
      planoId: PLAN_WITH_OWNER_AFTER.id,
      origem: "automation:regra-1",
      agora: NOW,
    };

    expect(await aplicarPlanoDeTarefas(db, order)).toEqual({ ok: false, codigo: "sem_dono" });
    expect(await aplicarPlanoDeTarefas(db, order)).toEqual({ ok: false, codigo: "sem_dono" });



    expect((await tasksOf(ORG)).length).toBe(before);
    expect(await activitiesOf(LEAD_WITHOUT_OWNER, "task_plan_applied")).toHaveLength(0);
  });

  it("title that becomes empty in the middle is also rejected before the first INSERT", async () => {
    const before = (await tasksOf(ORG)).length;
    const order = {
      organizationId: ORG,
      leadId: LEAD_WITHOUT_NAME,
      planoId: PLAN_TITULO_EMPTY.id,
      origem: "automation:regra-1",
      agora: NOW,
    };

    expect(await aplicarPlanoDeTarefas(db, order)).toEqual({ ok: false, codigo: "titulo_vazio" });
    expect((await tasksOf(ORG)).length).toBe(before);
  });
});

describe("checkDemand — the ruler of the link with service", () => {
  it("the organization's open demand is accepted; closed is rejected with its own code", async () => {
    expect(await conferirDemanda(db, ORG, REQUEST_OPEN)).toBe("aceita");
    expect(await conferirDemanda(db, ORG, REQUEST_CLOSED)).toBe("encerrada");
  });

  it("⭐ demand from ANOTHER organization is `fora_da_organizacao` — the filter is SQL, not RLS", async () => {
    expect(await conferirDemanda(db, ORG, REQUEST_B)).toBe("fora_da_organizacao");
    expect(await conferirDemanda(db, ORG_B, REQUEST_OPEN)).toBe("fora_da_organizacao");
  });

  it("bank error becomes `falha_na_consulta`, never accept (id not in uuid format)", async () => {
    expect(await conferirDemanda(db, ORG, "nao-e-um-uuid")).toBe("falha_na_consulta");
  });
});

describe("checkResponsavel — the team's ruler, about SQL", () => {
  it("active member is accepted", async () => {
    expect(await conferirResponsavel(db, ORG, OWNER)).toBe("aceito");
  });

  it("viewer, revoked and people from another organization are rejected", async () => {
    expect(await conferirResponsavel(db, ORG, VIEWER)).toBe("fora_da_equipe");
    expect(await conferirResponsavel(db, ORG, REPEALED)).toBe("fora_da_equipe");
    expect(await conferirResponsavel(db, ORG, USER_B)).toBe("fora_da_equipe");
    expect(await conferirResponsavel(db, ORG_B, OWNER)).toBe("fora_da_equipe");
  });
});

describe("isolation between organizations with the new query", () => {
  it("⭐ organization A does not READ B’s task (nor that of B’s own business)", async () => {
    const createdInB = await criarTarefaInterna(db, {
      organizationId: ORG_B,
      titulo: "Tarefa da B",
      venceEmDias: 0,
      atribuirA: "dono_do_lead",
      prioridade: "medium",
      leadId: LEAD_B,
      origem: "automation:regra-1",
      agora: NOW,
    });
    expect(createdInB.ok).toBe(true);
    if (!createdInB.ok) return;

    const vistasBy = await db.query<{ id: string }>(
      `select id from crm_tasks where organization_id = $1 and id = $2`,
      [ORG, createdInB.tarefa_id],
    );
    expect(vistasBy).toEqual([]);

    const vistasByB = await db.query<{ id: string }>(
      `select id from crm_tasks where organization_id = $1 and id = $2`,
      [ORG_B, createdInB.tarefa_id],
    );
    expect(vistasByB).toHaveLength(1);
  });

  it("⭐ organization A does not WRITE task in B's business — `sem_alvo`, 0 new line", async () => {
    const beforeB = (await tasksOf(ORG_B)).length;
    const beforeLocal = (await tasksOf(ORG)).length;

    const result = await criarTarefaInterna(db, {
      organizationId: ORG,
      titulo: "Tarefa que não pode existir",
      venceEmDias: 0,
      atribuirA: { usuario_id: OWNER },
      prioridade: "high",
      leadId: LEAD_B,
      origem: "automation:regra-1",
      agora: NOW,
    });

    expect(result).toEqual({ ok: false, codigo: "sem_alvo" });
    expect((await tasksOf(ORG_B)).length).toBe(beforeB);
    expect((await tasksOf(ORG)).length).toBe(beforeLocal);
  });

  it("⭐ plan with the SAME ID configured in both does not apply to the other's business", async () => {
    const beforeB = (await tasksOf(ORG_B)).length;

    const result = await aplicarPlanoDeTarefas(db, {
      organizationId: ORG,
      leadId: LEAD_B,
      planoId: PLAN_3_STEPS.id,
      origem: "automation:regra-1",
      agora: NOW,
    });

    expect(result).toEqual({ ok: false, codigo: "sem_alvo" });
    expect((await tasksOf(ORG_B)).length).toBe(beforeB);
  });

  it("recording activity with another organization's business is not achievable by the task rule", async () => {
    const leadOfB = await db.queryOne<{ id: string }>(
      `select id from crm_leads where id = $1 and organization_id = $2`,
      [LEAD_B, ORG],
    );
    expect(leadOfB).toBeNull();

    const ok = await registraAtividadeDaTarefa(db, {
      organizationId: ORG,
      tarefa: {
        id: "e3715000-0000-4000-8000-0000000009ff",
        title: "Linha da A sobre negócio lido da A",
        due_date: NOW.toISOString(),
        priority: "medium",
        lead_id: LEAD,
        contact_id: CONTACT,
      },
      tipo: "task_created",
      actor: { type: "user", id: OWNER },
    });
    expect(ok.ok).toBe(true);
  });
});
