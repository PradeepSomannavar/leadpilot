import { describe, it, expect, vi } from "vitest";

import type { ActionCtx } from "@/lib/automation/types";
import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/assign-owner";

const NEW_OWNER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "33333333-3333-4333-8333-333333333333";

interface RecordedRpc {
  nome: string;
  args: Record<string, unknown>;
}

interface DatabaseState {
  membro?: { user_id: string; role: string } | null;

  movidas?: number;
  erroDaCarteira?: string;

  erroDasConversas?: string;

  contatoDoNegocio?: string | null;
}

function databaseFake(state: DatabaseState = {}) {
  const rpcs: RecordedRpc[] = [];
  const updates: Array<{ tabela: string; valores: Record<string, unknown> }> = [];
  const otherTables: string[] = [];

  const admin = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ nome: name, args });
      if (name === "fn_definir_carteira_do_cliente") {
        return state.erroDaCarteira
          ? { data: null, error: { message: state.erroDaCarteira } }
          : { data: args.p_dono, error: null };
      }
      if (name === "fn_passar_conversas_do_contato") {
        return state.erroDasConversas
          ? { data: null, error: { message: state.erroDasConversas } }
          : { data: state.movidas ?? 0, error: null };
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
                maybeSingle: async () => ({ data: { contact_id: state.contatoDoNegocio ?? null }, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "user_organizations") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                is: () => ({
                  maybeSingle: async () => ({ data: state.membro ?? { user_id: NEW_OWNER, role: "agent" }, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      otherTables.push(table);
      throw new Error(`a ação não deveria consultar ${table}`);
    }),
  };

  return { admin, rpcs, atualizacoes: updates, outrasTabelas: otherTables };
}

function ctx(
  admin: ReturnType<typeof databaseFake>["admin"],
  deal: { id: string; contact_id?: string | null } = { id: "lead-1", contact_id: CONTACT },
  contactOfContext = true,
): ActionCtx {
  return {
    admin: admin as unknown as ActionCtx["admin"],
    organizationId: "org-1",
    ruleId: "rule-1",
    ruleName: "Passagem para o Closer",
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
    context: contactOfContext ? { lead: deal, contact: { id: CONTACT } } : { lead: deal },
  };
}

const onlyDeal = { user_id: NEW_OWNER };

describe("assign_owner — SDR → Closer handoff (#3514)", () => {
  it("with both options off, does EXACTLY what it did before: only the deal", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), onlyDeal);


    expect(r).toEqual({ type: "assign_owner", status: "success", detail: { user_id: NEW_OWNER } });

    expect(database.atualizacoes).toHaveLength(1);
    expect(database.atualizacoes[0]?.tabela).toBe("crm_leads");
    expect(database.rpcs).toEqual([]);
    expect(database.outrasTabelas).toEqual([]);
  });

  it("explicit `false` is equivalent to absence: no accidental handoff", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), {
      ...onlyDeal,
      contato: false,
      conversas: false,
    });
    expect(r.detail).toEqual({ user_id: NEW_OWNER });
    expect(database.rpcs).toEqual([]);
  });

  it("with `contato` enabled, transfers the portfolio through its sole entry point, without an actor and with system origin", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), { ...onlyDeal, contato: true });

    expect(database.rpcs).toEqual([
      {
        nome: "fn_definir_carteira_do_cliente",
        args: {
          p_org: "org-1",


          p_actor: null,
          p_contact: CONTACT,
          p_dono: NEW_OWNER,
          p_origem: "automacao",
        },
      },
    ]);

    expect(database.atualizacoes.map((a) => a.tabela)).toEqual(["crm_leads"]);

    expect(database.outrasTabelas).toEqual([]);
    expect(r.status).toBe("success");
    expect(r.detail).toEqual({ user_id: NEW_OWNER, carteira: "ok" });
  });

  it("with `conversas` enabled, handoff makes ONE database-function call and uses its count", async () => {
    const database = databaseFake({ movidas: 2 });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), { ...onlyDeal, conversas: true });

    expect(database.rpcs).toEqual([
      {
        nome: "fn_passar_conversas_do_contato",
        args: { p_org: "org-1", p_contact: CONTACT, p_dono: NEW_OWNER },
      },
    ]);
    expect(database.outrasTabelas).toEqual([]);
    expect(database.atualizacoes.map((a) => a.tabela)).toEqual(["crm_leads"]);
    expect(r.status).toBe("success");
    expect(r.detail).toEqual({ user_id: NEW_OWNER, conversas: { movidas: 2 } });
  });

  it("zero transferred conversations is success with zero, not an invented count", async () => {
    const database = databaseFake({ movidas: 0 });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), { ...onlyDeal, conversas: true });
    expect(r.status).toBe("success");
    expect(r.detail).toEqual({ user_id: NEW_OWNER, conversas: { movidas: 0 } });
  });

  it("both options together: deal, portfolio and conversations, in that order", async () => {
    const database = databaseFake({ movidas: 1 });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), {
      ...onlyDeal,
      contato: true,
      conversas: true,
    });

    expect(database.rpcs.map((c) => c.nome)).toEqual([
      "fn_definir_carteira_do_cliente",
      "fn_passar_conversas_do_contato",
    ]);
    expect(r).toEqual({
      type: "assign_owner",
      status: "success",
      detail: { user_id: NEW_OWNER, carteira: "ok", conversas: { movidas: 1 } },
    });
  });

  it("a failed portfolio transfer does not undo the deal, but the action does NOT claim full success", async () => {
    const database = databaseFake({ erroDaCarteira: "carteira_dono_invalido" });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), { ...onlyDeal, contato: true });

    expect(database.atualizacoes).toHaveLength(1);
    expect(r.status).toBe("failed");
    expect(r.error).toBe("carteira_nao_passou");
    expect(r.detail).toEqual({
      user_id: NEW_OWNER,
      carteira: "falhou",
      erro: "carteira_dono_invalido",
    });
  });

  it("a failed conversation transfer returns `conversas_nao_passaram` with the technical detail", async () => {
    const database = databaseFake({ erroDasConversas: "assignee_not_eligible_member" });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), { ...onlyDeal, conversas: true });

    expect(database.atualizacoes).toHaveLength(1);
    expect(r.status).toBe("failed");
    expect(r.error).toBe("conversas_nao_passaram");
    expect(r.detail).toEqual({
      user_id: NEW_OWNER,
      conversas: "falhou",
      erro: "assignee_not_eligible_member",
    });
  });

  it("when both transfers fail, the portfolio error takes precedence in the detail and code", async () => {
    const database = databaseFake({
      erroDasConversas: "assignee_not_eligible_member",
      erroDaCarteira: "carteira_dono_invalido",
    });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin), {
      ...onlyDeal,
      contato: true,
      conversas: true,
    });

    expect(r.error).toBe("carteira_nao_passou");
    expect(r.detail).toEqual({
      user_id: NEW_OWNER,
      carteira: "falhou",
      erro: "carteira_dono_invalido",
      conversas: "falhou",
    });
  });

  it("deal without a contact: the owner changes and the handoff is declared without inventing an error", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, { id: "lead-1", contact_id: null }, false), {
      ...onlyDeal,
      contato: true,
      conversas: true,
    });

    expect(database.rpcs).toEqual([]);
    expect(r).toEqual({ type: "assign_owner", status: "success", detail: { user_id: NEW_OWNER, passagem: "sem_contato" } });
  });

  it("without a contact in context, the fallback reads the DEAL contact", async () => {
    const database = databaseFake({ contatoDoNegocio: CONTACT });
    const r = await getAction("assign_owner")!.execute(ctx(database.admin, { id: "lead-1" }, false), {
      ...onlyDeal,
      contato: true,
    });
    expect(database.rpcs[0]?.args.p_contact).toBe(CONTACT);
    expect(r.detail).toEqual({ user_id: NEW_OWNER, carteira: "ok" });
  });

  it("rotation has neither checkbox: the action continues advancing the queue", async () => {
    const database = databaseFake();
    const r = await getAction("assign_owner")!.execute(
      ctx(database.admin),
      { modo: "rodizio", fila: [{ user_id: NEW_OWNER, pausado: false }] },
    );
    expect(database.rpcs.map((c) => c.nome)).toEqual(["fn_automation_rodizio_atribuir"]);
    expect(database.outrasTabelas).toEqual([]);
    expect(r.status).toBe("failed");
  });
});
