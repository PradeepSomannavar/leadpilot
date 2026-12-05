import { describe, expect, it, vi } from "vitest";

import type { ActionCtx } from "@/lib/automation/types";
import { getAction } from "@/lib/automation/actions";
import { createAutomationRuleSchema } from "@/lib/schemas/webhooks";
import { translate } from "@/lib/i18n/dicionario";
import "@/lib/automation/actions/assign-owner";

const ASSIGNEE = "11111111-1111-4111-8111-111111111111";
const PORTFOLIO = "22222222-2222-4222-8222-222222222222";
const FALLBACK = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";

const DESTINATIONS = ["responsavel_do_negocio", "dono_da_carteira"] as const;

const DESTINATION_WITH_FIXED = {
  modo: "destino",
  destinos: [...DESTINATIONS],
  fallback: { modo: "fixo", user_id: FALLBACK },
};

interface DatabaseState {

  membros?: Record<string, { user_id: string; role: string } | null>;

  rodizio?: { user_id: string; posicao: number } | { motivo: string };
  movidas?: number;
  erroDaConsultaDeMembro?: string;
}

function defaultMembers(): Record<string, { user_id: string; role: string }> {
  return {
    [ASSIGNEE]: { user_id: ASSIGNEE, role: "agent" },
    [PORTFOLIO]: { user_id: PORTFOLIO, role: "agent" },
    [FALLBACK]: { user_id: FALLBACK, role: "agent" },
  };
}

function databaseFake(state: DatabaseState = {}) {
  const members = state.membros ?? defaultMembers();
  const rpcs: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const updates: Array<{ tabela: string; valores: Record<string, unknown> }> = [];
  const queriesOfMember: string[] = [];

  const admin = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ nome: name, args });
      if (name === "fn_definir_carteira_do_cliente") return { data: args.p_dono, error: null };
      if (name === "fn_passar_conversas_do_contato") return { data: state.movidas ?? 0, error: null };
      if (name === "fn_automation_rodizio_atribuir") {
        return { data: state.rodizio ?? { user_id: FALLBACK, posicao: 1 }, error: null };
      }
      return { data: null, error: null };
    }),
    from: vi.fn((table: string) => {
      if (table === "crm_leads") {
        return {
          update: (values: Record<string, unknown>) => ({
            eq: () => ({
              eq: async () => {
                updates.push({ tabela: table, valores: values });
                return { error: null };
              },
            }),
          }),
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { contact_id: CONTACT }, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "user_organizations") {
        return {
          select: () => ({
            eq: () => ({
              eq: (_column: string, value: string) => {
                queriesOfMember.push(value);
                return {
                  is: () => ({
                    maybeSingle: async () =>
                      state.erroDaConsultaDeMembro
                        ? { data: null, error: { message: state.erroDaConsultaDeMembro } }
                        : { data: members[value] ?? null, error: null },
                  }),
                };
              },
            }),
          }),
        };
      }
      throw new Error(`a ação não deveria consultar ${table}`);
    }),
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: { id, user_metadata: { full_name: `Pessoa ${id.slice(0, 4)}` } } },
        }),
      },
    },
  };

  return { admin, rpcs, atualizacoes: updates, consultasDeMembro: queriesOfMember };
}

function ctx(
  admin: ReturnType<typeof databaseFake>["admin"],
  deal: { id: string; owner_user_id: string | null; owner_kind?: string | null; contact_id?: string | null },
  contact: { id: string; carteira_user_id: string | null } | null = { id: CONTACT, carteira_user_id: PORTFOLIO },
): ActionCtx {
  return {
    admin: admin as unknown as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Pós-venda do vendedor",
    requestId: "evt-1",
    event: {
      id: "evt-1",
      organization_id: "org-1",
      event_type: "lead.stage_changed",
      entity_kind: "crm_lead",
      entity_id: deal.id,
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    },
    context: contact ? { lead: deal, contact: contact } : { lead: deal },
  };
}

const DEAL_WITH_ASSIGNEE = { id: "lead-1", owner_user_id: ASSIGNEE, owner_kind: "user" };
const DEAL_WITHOUT_ASSIGNEE = { id: "lead-1", owner_user_id: null, owner_kind: null };

describe("assign_owner — dynamic destination (#3804)", () => {
  it("assigns the DEAL ASSIGNEE and records that destination as decisive", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, DEAL_WITH_ASSIGNEE), DESTINATION_WITH_FIXED);

    expect(database.atualizacoes).toHaveLength(1);
    expect(database.atualizacoes[0]?.valores.owner_user_id).toBe(ASSIGNEE);
    expect(r).toMatchObject({
      type: "assign_owner",
      status: "success",
      detail: { user_id: ASSIGNEE, destino: "responsavel_do_negocio" },
    });

    expect(database.rpcs).toEqual([]);
  });

  it("without a card assignee, assigns the CONTACT PORTFOLIO OWNER", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, DEAL_WITHOUT_ASSIGNEE), DESTINATION_WITH_FIXED);

    expect(database.atualizacoes[0]?.valores.owner_user_id).toBe(PORTFOLIO);
    expect(r.detail).toMatchObject({ user_id: PORTFOLIO, destino: "dono_da_carteira" });

    expect(r.detail?.descartes).toEqual([{ elo: "responsavel_do_negocio", motivo: "ausente" }]);
  });

  it("an assignee who is NOT an active member is rejected and the chain continues", async () => {
    const database = databaseFake({
      membros: {

        [ASSIGNEE]: null,
        [PORTFOLIO]: { user_id: PORTFOLIO, role: "agent" },
        [FALLBACK]: { user_id: FALLBACK, role: "agent" },
      },
    });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, DEAL_WITH_ASSIGNEE), DESTINATION_WITH_FIXED);

    expect(database.consultasDeMembro).toEqual([ASSIGNEE, PORTFOLIO]);
    expect(database.atualizacoes[0]?.valores.owner_user_id).toBe(PORTFOLIO);
    expect(r.detail).toMatchObject({ user_id: PORTFOLIO, destino: "dono_da_carteira" });
    expect(r.detail?.descartes).toEqual([{ elo: "responsavel_do_negocio", motivo: "recusado" }]);
  });

  it("a `viewer` cannot receive: fixed-mode validation also applies to resolved destinations", async () => {
    const database = databaseFake({
      membros: {
        [ASSIGNEE]: { user_id: ASSIGNEE, role: "viewer" },
        [PORTFOLIO]: { user_id: PORTFOLIO, role: "agent" },
        [FALLBACK]: { user_id: FALLBACK, role: "agent" },
      },
    });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, DEAL_WITH_ASSIGNEE), DESTINATION_WITH_FIXED);

    expect(r.detail).toMatchObject({ user_id: PORTFOLIO, destino: "dono_da_carteira" });
  });

  it("without an assignee or portfolio, the FIXED PERSON FALLBACK receives", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(
      ctx(database.admin, DEAL_WITHOUT_ASSIGNEE, { id: CONTACT, carteira_user_id: null }),
      DESTINATION_WITH_FIXED,
    );

    expect(database.atualizacoes[0]?.valores.owner_user_id).toBe(FALLBACK);
    expect(r.detail).toMatchObject({ user_id: FALLBACK, destino: "fallback_fixo" });
  });

  it("with ROUND-ROBIN fallback, the rotation function chooses the person for the handoff", async () => {
    const database = databaseFake({ rodizio: { user_id: FALLBACK, posicao: 2 }, movidas: 3 });
    const r = await getAction("assign_owner")!.execute(
      ctx(database.admin, DEAL_WITHOUT_ASSIGNEE, { id: CONTACT, carteira_user_id: null }),
      {
        modo: "destino",
        destinos: [...DESTINATIONS],
        fallback: { modo: "rodizio", fila: [{ user_id: FALLBACK, pausado: false }] },
        contato: true,
        conversas: true,
      },
    );


    expect(database.rpcs.map((c) => c.nome)).toEqual([
      "fn_automation_rodizio_atribuir",
      "fn_definir_carteira_do_cliente",
      "fn_passar_conversas_do_contato",
    ]);
    expect(database.rpcs[0]?.args).toEqual({ p_org: "org-1", p_rule: "rule-1", p_lead: "lead-1", p_event: "evt-1" });

    expect(database.atualizacoes).toEqual([]);
    expect(r.status).toBe("success");
    expect(r.detail).toMatchObject({
      user_id: FALLBACK,
      posicao: 2,
      destino: "fallback_rodizio",
      carteira: "ok",
      conversas: { movidas: 3 },
    });
  });

  it("round-robin fallback with nobody available is NOT success: the database reason is shown", async () => {
    const database = databaseFake({ rodizio: { motivo: "ninguem_disponivel" } });
    const r = await getAction("assign_owner")!.execute(
      ctx(database.admin, DEAL_WITHOUT_ASSIGNEE, { id: CONTACT, carteira_user_id: null }),
      { ...DESTINATION_WITH_FIXED, fallback: { modo: "rodizio", fila: [{ user_id: FALLBACK, pausado: true }] } },
    );

    expect(r.status).toBe("skipped");
    expect(r.detail).toEqual({ reason: "ninguem_disponivel" });
  });

  it("options from #3514 use the SAME entry points with the person resolved by the chain", async () => {
    const database = databaseFake({ movidas: 1 });
    const r = await getAction("assign_owner")!.execute(
      ctx(database.admin, DEAL_WITH_ASSIGNEE),
      { ...DESTINATION_WITH_FIXED, contato: true, conversas: true },
    );

    expect(database.rpcs).toEqual([
      {
        nome: "fn_definir_carteira_do_cliente",
        args: { p_org: "org-1", p_actor: null, p_contact: CONTACT, p_dono: ASSIGNEE, p_origem: "automacao" },
      },
      {
        nome: "fn_passar_conversas_do_contato",
        args: { p_org: "org-1", p_contact: CONTACT, p_dono: ASSIGNEE },
      },
    ]);
    expect(r.detail).toMatchObject({
      user_id: ASSIGNEE,
      destino: "responsavel_do_negocio",
      carteira: "ok",
      conversas: { movidas: 1 },
    });
  });


  it("an unavailable membership query remains `membro_indeterminado`, not `sem_destino`", async () => {
    const database = databaseFake({ erroDaConsultaDeMembro: "timeout" });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, DEAL_WITH_ASSIGNEE), DESTINATION_WITH_FIXED);

    expect(r.status).toBe("failed");
    expect(r.error).toBe("membro_indeterminado");
  });
});

describe("dynamic destination configuration at the API boundary", () => {
  const rule = (config: Record<string, unknown>) => ({
    name: "Pós-venda do vendedor",
    trigger_event: "lead.stage_changed",
    conditions: [],
    actions: [{ type: "assign_owner", config }],
    trigger_config: {},
  });

  it("accepts `destino` mode with both destinations and the fallback", () => {
    const r = createAutomationRuleSchema.safeParse(rule(DESTINATION_WITH_FIXED));
    expect(r.success).toBe(true);
  });

  it("rejects a rule without a fallback: the action must have a destination", () => {
    const r = createAutomationRuleSchema.safeParse(rule({ modo: "destino", destinos: [...DESTINATIONS] }));
    expect(r.success).toBe(false);
  });

  it("rejects duplicate destinations and empty lists", () => {
    expect(
      createAutomationRuleSchema.safeParse(
        rule({
          modo: "destino",
          destinos: ["dono_da_carteira", "dono_da_carteira"],
          fallback: { modo: "fixo", user_id: FALLBACK },
        }),
      ).success,
    ).toBe(false);
    expect(
      createAutomationRuleSchema.safeParse(
        rule({ modo: "destino", destinos: [], fallback: { modo: "fixo", user_id: FALLBACK } }),
      ).success,
    ).toBe(false);
  });

  it("fallback rotation counts toward the ONE rotation per rule limit", () => {
    const r = createAutomationRuleSchema.safeParse({
      name: "Dois rodízios",
      trigger_event: "lead.stage_changed",
      conditions: [],
      actions: [
        { type: "assign_owner", config: { modo: "rodizio", fila: [{ user_id: FALLBACK, pausado: false }] } },
        {
          type: "assign_owner",
          config: {
            modo: "destino",
            destinos: [...DESTINATIONS],
            fallback: { modo: "rodizio", fila: [{ user_id: PORTFOLIO, pausado: false }] },
          },
        },
      ],
      trigger_config: {},
    });
    expect(r.success).toBe(false);
  });
});
