import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor } from "@/lib/api/handlers/types";
import {
  criarEntradaAutomatica,
  listarEntradasAutomaticas,
  recebimentosDaEntrada,
  type DepsDaOperacao,
} from "@/lib/operacao/entradas-automaticas";
import { listarMarcadores, listarTime } from "@/lib/operacao/marcadores-e-time";
import { preencherModeloDeMensagem } from "@/lib/operacao/modelos-de-mensagem";
import {
  definirRegraAtiva,
  execucoesDasRegras,
  listarRegrasAutomaticas,
} from "@/lib/operacao/regras-automaticas";
import { MENSAGEM_CAMPO_DE_DATA_DO_CONTATO } from "@/lib/automation/campo-do-gatilho-de-data";
import { ORG_ID, OUTRA_ORG, PIPE, USER_ID, etapa, funilRow, makeDb } from "@/tests/helpers/stages-db-double";

const AGENT: Actor = { type: "ai_agent", id: "aa11", role: "agent" };
const PERSON: Actor = { type: "user", id: USER_ID, role: "manager" };

function deps(db: ReturnType<typeof makeDb>, actor: Actor = PERSON): DepsDaOperacao {
  return {
    supabase: db.client as unknown as SupabaseClient,
    organizationId: ORG_ID,
    actor,
    requestId: "req-1",
  };
}


async function refusal(fn: () => Promise<unknown>): Promise<ApiError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof ApiError) return err;
    throw err;
  }
  throw new Error("a operação NÃO recusou — era para ter lançado ApiError");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("create automatic contact entry — tenancy under service-role", () => {
  const ENTRY = {
    name: "Formulário do site",
    default_pipeline_id: PIPE,
    default_stage_id: "e1",
  };

  it("creates when the funnel and stage are from the organization", async () => {
    const db = makeDb({ stages: [etapa({ id: "e1", name: "New" })] });
    const created = await criarEntradaAutomatica(deps(db), ENTRY);

    expect(created.name).toBe("Formulário do site");
    expect(created.path_token).toEqual(expect.any(String));
    expect(db.escritas.filter((e) => e.table === "webhook_sources")).toHaveLength(1);
  });

  it("⭐ funnel from ANOTHER organization → decline and NO writing", async () => {
    const db = makeDb({
      pipelineOrg: OUTRA_ORG,
      stages: [etapa({ id: "e1", name: "New", organization_id: OUTRA_ORG })],
    });
    const error = await refusal(() => criarEntradaAutomatica(deps(db), ENTRY));

    expect(error.status).toBe(422);
    expect(error.message).toContain("That pipeline doesn't exist here.");
    expect(db.escritas).toEqual([]);
  });

  it("stage of ANOTHER funnel from the same org → refusal and no writing", async () => {


    const db = makeDb({
      stages: [etapa({ id: "e1", name: "New", pipeline_id: "outro-funil" })],
    });
    const error = await refusal(() => criarEntradaAutomatica(deps(db), ENTRY));

    expect(error.status).toBe(422);
    expect(error.message).toContain("That stage doesn't belong to the chosen pipeline.");
    expect(db.escritas).toEqual([]);
  });

  it("ARCHIVED step → decline: contacts would fall outside the frame", async () => {
    const db = makeDb({ stages: [etapa({ id: "e1", name: "New", is_archived: true })] });
    const error = await refusal(() => criarEntradaAutomatica(deps(db), ENTRY));

    expect(error.status).toBe(422);
    expect(error.message).toContain("archived");
    expect(db.escritas).toEqual([]);
  });

  it("entry from another organization does not appear in the list", async () => {
    const db = makeDb({
      webhookSources: [
        { id: "w1", organization_id: ORG_ID, name: "Minha", is_active: true, secret_encrypted: null },
        { id: "w2", organization_id: OUTRA_ORG, name: "Alheia", is_active: true, secret_encrypted: null },
      ],
    });
    const list = await listarEntradasAutomaticas(deps(db));
    expect(list.map((f) => f.name)).toEqual(["Minha"]);
  });

  it("rule from another organization does not appear in the list", async () => {
    const db = makeDb({
      automationRules: [
        { id: "r1", organization_id: ORG_ID, name: "Minha", is_active: true, actions: [], conditions: [] },
        { id: "r2", organization_id: OUTRA_ORG, name: "Alheia", is_active: true, actions: [], conditions: [] },
      ],
    });
    const list = await listarRegrasAutomaticas(deps(db));
    expect(list.map((r) => r.name)).toEqual(["Minha"]);
  });

  it("call rule from another organization → 404, and no writing", async () => {
    const db = makeDb({
      automationRules: [
        { id: "r2", organization_id: OUTRA_ORG, name: "Alheia", is_active: false, actions: [], conditions: [] },
      ],
    });
    const error = await refusal(() => definirRegraAtiva(deps(db, AGENT), { id: "r2", ativa: true }));

    expect(error.status).toBe(404);
    expect(db.escritas).toEqual([]);

    expect(db.tabelas.automation_rules[0]?.is_active).toBe(false);
  });
});

describe("reconnecting via MCP undergoes the same refusal as the trigger by date (#2791)", () => {
  const pipeline = funilRow({
    id: PIPE,
    name: "Ateliê",
    settings: {
      fields: [
        { key: "nascimento", label: "Nascimento", type: "date", escopo: "contato" },
        { key: "entrega", label: "Entrega", type: "date", escopo: "negocio" },
      ],
    },
  });
  const rule = (field: string) => ({
    id: "r1",
    organization_id: ORG_ID,
    name: "Aniversário",
    is_active: false,
    actions: [],
    conditions: [],
    trigger_event: "lead.date_field_due",
    trigger_config: { pipeline_id: PIPE, campo: field, dias: 0 },
  });

  it("⭐ reconnect with contact field → 422 and no writing", async () => {
    const db = makeDb({ pipelines: [pipeline], automationRules: [rule("nascimento")] });
    const error = await refusal(() => definirRegraAtiva(deps(db, AGENT), { id: "r1", ativa: true }));

    expect(error.status).toBe(422);
    expect(error.message).toBe(MENSAGEM_CAMPO_DE_DATA_DO_CONTATO);
    expect(db.escritas).toEqual([]);
  });

  it("control: reconnect with the business field passes, and disconnect that of the contact as well", async () => {
    const db = makeDb({ pipelines: [pipeline], automationRules: [rule("entrega")] });
    await definirRegraAtiva(deps(db, AGENT), { id: "r1", ativa: true });
    expect(db.escritas.filter((e) => e.table === "automation_rules")).toHaveLength(1);

    const db2 = makeDb({ pipelines: [pipeline], automationRules: [{ ...rule("nascimento"), is_active: true }] });
    await definirRegraAtiva(deps(db2, AGENT), { id: "r1", ativa: false });
    expect(db2.escritas.filter((e) => e.table === "automation_rules")).toHaveLength(1);
  });
});

describe("what reading DOES NOT return", () => {
  it("automatic input exits with has_secret, never with the secret", async () => {
    const db = makeDb({
      webhookSources: [
        {
          id: "w1",
          organization_id: ORG_ID,
          name: "Website",
          is_active: true,
          secret_encrypted: "deadbeefcafe",
        },
      ],
    });
    const [source] = await listarEntradasAutomaticas(deps(db));

    expect(source?.has_secret).toBe(true);


    expect(JSON.stringify(source)).not.toContain("deadbeefcafe");
    expect(source).not.toHaveProperty("secret_encrypted");
  });

  it("⭐ automatic rule exits without action config (URL and secret remain)", async () => {
    const db = makeDb({
      automationRules: [
        {
          id: "r1",
          organization_id: ORG_ID,
          name: "Avisar o ERP",
          is_active: true,
          trigger_event: "lead.created",
          conditions: [{ field: "x", op: "eq", value: "y" }],
          actions: [
            {
              type: "call_webhook",
              config: { url: "https://erp.interno.exemplo/hook", secret_enc: "abc123" },
            },
            { type: "add_tag", config: { tags: ["novo"] } },
          ],
          run_count: 3,
        },
      ],
    });
    const [rule] = await listarRegrasAutomaticas(deps(db));


    expect(rule?.acoes).toEqual(["call_webhook", "add_tag"]);
    expect(rule?.quantidade_de_condicoes).toBe(1);

    const serializado = JSON.stringify(rule);
    expect(serializado).not.toContain("erp.interno.exemplo");
    expect(serializado).not.toContain("abc123");
  });

  it("⭐ receipt returns the NAMES of the fields, never what the person typed", async () => {
    const db = makeDb({
      webhookSources: [
        { id: "w1", organization_id: ORG_ID, name: "Website", path_token: "tok", secret_encrypted: null },
      ],
    });
    db.tabelas.crm_pipelines.push();
    (db.tabelas as unknown as Record<string, unknown[]>).webhook_events_log = [
      {
        id: "ev1",
        webhook_path_token: "tok",
        received_at: "2026-08-04T10:00:00Z",
        valid_signature: true,
        status: "ok",
        payload_parsed: { name: "Joana da Silva", phone: "+5511999998888" },
      },
    ];

    const [event] = await recebimentosDaEntrada(deps(db), { id: "w1", limite: 20 });

    expect(event?.campos_recebidos).toEqual(["name", "phone"]);
    const serializado = JSON.stringify(event);
    expect(serializado).not.toContain("Joana");
    expect(serializado).not.toContain("999998888");
  });

  it("team leaves with paper and user_id, without email or name", async () => {
    const db = makeDb();
    (db.tabelas as unknown as Record<string, unknown[]>).user_organizations = [
      {
        user_id: USER_ID,
        organization_id: ORG_ID,
        role: "manager",
        accepted_at: "2026-01-01T00:00:00Z",
        revoked_at: null,
        created_at: "2026-01-01T00:00:00Z",
        email: "atendente@empresa.exemplo",
      },
    ];

    const [person] = await listarTime(deps(db));

    expect(person?.papel).toBe("manager");
    expect(person?.convite_pendente).toBe(false);
    expect(JSON.stringify(person)).not.toContain("atendente@empresa.exemplo");
  });

  it("execution returns only the actions that failed", async () => {
    const db = makeDb({
      automationRules: [
        { id: "r1", organization_id: ORG_ID, name: "Avisar o ERP", is_active: true, actions: [], conditions: [] },
      ],
    });
    (db.tabelas as unknown as Record<string, unknown[]>).automation_rule_runs = [
      {
        id: "run1",
        organization_id: ORG_ID,
        rule_id: "r1",
        status: "partial",
        created_at: "2026-08-04T10:00:00Z",
        error: null,
        automation_rules: { name: "Avisar o ERP" },
        actions_result: [
          { type: "add_tag", status: "success" },
          { type: "call_webhook", status: "failed", error: "connect ECONNREFUSED" },
        ],
      },
    ];

    const [execution] = await execucoesDasRegras(deps(db), { limite: 20 });

    expect(execution?.status).toBe("partial");
    expect(execution?.regra).toBe("Avisar o ERP");
    expect(execution?.falhas).toEqual([
      { acao: "call_webhook", erro: "connect ECONNREFUSED" },
    ]);
  });
});

describe("configuration change authorship", () => {
  const RULE = [
    { id: "r1", organization_id: ORG_ID, name: "Boas-vindas", is_active: false, actions: [], conditions: [] },
  ];

  it("⭐ rule linked by AGENT records authorship 'ai'", async () => {
    const db = makeDb({ automationRules: [...RULE] });
    await definirRegraAtiva(deps(db, AGENT), { id: "r1", ativa: true });

    const write = db.escritas.find((e) => e.table === "automation_rules");
    expect(write?.patch).toMatchObject({
      is_active: true,
      last_change_actor_kind: "ai",
    });
    expect((write?.patch as Record<string, unknown>).last_change_at).toEqual(expect.any(String));
  });

  it("rule linked by a PERSON records authorship 'user'", async () => {


    const db = makeDb({ automationRules: [...RULE] });
    await definirRegraAtiva(deps(db, PERSON), { id: "r1", ativa: true });

    expect(db.escritas.find((e) => e.table === "automation_rules")?.patch).toMatchObject({
      last_change_actor_kind: "user",
    });
  });

  it("Automatic input created by the agent does not invent a human owner", async () => {
    const db = makeDb({ stages: [etapa({ id: "e1", name: "New" })] });
    await criarEntradaAutomatica(deps(db, AGENT), {
      name: "Website",
      default_pipeline_id: PIPE,
      default_stage_id: "e1",
    });

    const write = db.escritas.find((e) => e.table === "webhook_sources");
    expect(write?.patch).toMatchObject({
      created_by_user_id: null,
      last_change_actor_kind: "ai",
    });
  });
});

describe("fill in ready answer", () => {
  function withTemplate(body: string, contact?: Record<string, unknown>) {
    const db = makeDb();
    (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
      { id: "t1", organization_id: ORG_ID, title: "Boas-vindas", body: body },
    ];
    (db.tabelas as unknown as Record<string, unknown[]>).contacts = contact ? [contact] : [];
    return db;
  }

  it("exchanges marking for customer data", async () => {
    const db = withTemplate("Olá {{nome}}, tudo bem?", {
      id: "c1",
      organization_id: ORG_ID,
      name: "Joana",
      phone_number: "+5511999998888",
      email: null,
    });
    const r = await preencherModeloDeMensagem(deps(db), { templateId: "t1", contactId: "c1" });

    expect(r.texto).toBe("Olá Joana, tudo bem?");
    expect(r.lacunas).toEqual([]);
  });

  it("⭐ without the data, it reports the gap instead of delivering the broken sentence", async () => {
    const db = withTemplate("Olá {{nome}}, tudo bem?");
    const r = await preencherModeloDeMensagem(deps(db), { templateId: "t1" });

    expect(r.texto).toBe("Olá , tudo bem?");
    expect(r.lacunas).toEqual(["nome"]);
  });

  it("template from another organization → 404", async () => {
    const db = makeDb();
    (db.tabelas as unknown as Record<string, unknown[]>).message_templates = [
      { id: "t1", organization_id: OUTRA_ORG, title: "Alheio", body: "oi" },
    ];
    const error = await refusal(() =>
      preencherModeloDeMensagem(deps(db), { templateId: "t1" }),
    );
    expect(error.status).toBe(404);
  });
});

describe("list markers", () => {
  it("combines the official vocabulary with what is in use, the most used first", async () => {
    const db = makeDb();
    (db.tabelas as unknown as Record<string, unknown[]>).organizations = [
      { id: ORG_ID, settings: { canonical_conversation_tags: ["urgente", "nunca-usado"] } },
    ];
    (db.tabelas as unknown as Record<string, unknown[]>).conversations = [
      { id: "c1", organization_id: ORG_ID, tags: ["urgente", "vip"] },
      { id: "c2", organization_id: ORG_ID, tags: ["urgente"] },
      { id: "c3", organization_id: OUTRA_ORG, tags: ["de-outra-empresa"] },
    ];

    const list = await listarMarcadores(deps(db));

    expect(list).toEqual([
      { marcador: "urgente", conversas: 2, oficial: true },
      { marcador: "vip", conversas: 1, oficial: false },
      { marcador: "nunca-usado", conversas: 0, oficial: true },
    ]);

    expect(list.map((m) => m.marcador)).not.toContain("de-outra-empresa");
  });
});
