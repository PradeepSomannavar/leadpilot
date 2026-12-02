import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

const root = path.resolve(__dirname, "..", "..");

const MODULE_NOTICE = "@/lib/carteira/aviso-ao-dono";
const MODULE_DEAL = "@/lib/carteira/negocio-novo";

function file(relativo: string): string {
  return readFileSync(path.join(root, relativo), "utf8");
}


function textContact(): string {
  const baseline = file("supabase/baseline.sql");
  const start = baseline.indexOf('CREATE TABLE IF NOT EXISTS "public"."contacts"');
  const block = start >= 0 ? baseline.slice(start, start + 6000) : "";
  const changes = [...baseline.matchAll(/alter table (?:public\.)?contacts\b[\s\S]{0,600}/gi)]
    .map((m) => m[0])
    .join("\n");
  return `${block}\n${changes}`;
}

describe("#2591 — slice 1: owner by contact", () => {
  it("the contact has an owner in the schema (portfolio_user_id in contacts)", () => {
    expect(
      textContact(),
      "sem carteira_user_id em contacts não existe dono por contato — só por negócio e por conversa",
    ).toContain("carteira_user_id");
  });

  it("the owner is recorded only through the server path (RPC + session lock)", () => {
    const baseline = file("supabase/baseline.sql");
    expect(baseline).toContain("fn_definir_carteira_do_cliente");
    expect(baseline, "a coluna precisa ficar fora do que o authenticated grava (#2591)").toContain(
      "trg_contacts_carteira_so_pelo_servidor",
    );
  });

  it("wallet port exists in API and charges `agent`+ with possession (#3746)", () => {
    const route = path.join(root, "app/api/v1/contacts/[id]/carteira/route.ts");
    expect(existsSync(route), "sem rota não há como pôr o cliente na carteira").toBe(true);
    const source = readFileSync(route, "utf8");


    expect(source).toContain('requireRole("agent"');
    expect(source).toContain("conferirPosse");

    expect(source).toContain("fn_definir_carteira_do_cliente");
  });
});

describe("#2591 — slice 2: notice to seller owner", () => {
  it("a message.received consumer notifies the owner seller", async () => {
    const record = file("lib/event-log/register-handlers.ts");
    expect(record, "sem registro não há aviso: o dreno não chama ninguém").toContain(
      "avisoAoDonoDaCarteira",
    );

    const { avisoAoDonoDaCarteira: noticeToOwnerOfPortfolio } = await import(  MODULE_NOTICE);
    expect(noticeToOwnerOfPortfolio.events).toContain("message.received");

    expect(noticeToOwnerOfPortfolio.naOrgParada).toBe("roda");
  });

  it("the warning rule: without an owner nothing changes; owner serving nothing changes; open task does not repeat", async () => {
    const { decidirAvisoDeCarteira: decideNoticeOfPortfolio } = await import(  MODULE_NOTICE);

    expect(decideNoticeOfPortfolio({ donoId: null, atendenteId: "u-b", tarefaAberta: false })).toBe(
      "sem_carteira",
    );
    expect(decideNoticeOfPortfolio({ donoId: "u-a", atendenteId: "u-a", tarefaAberta: false })).toBe(
      "dono_quem_atende",
    );
    expect(decideNoticeOfPortfolio({ donoId: "u-a", atendenteId: null, tarefaAberta: false })).toBe(
      "sem_atendente",
    );
    expect(decideNoticeOfPortfolio({ donoId: "u-a", atendenteId: "u-b", tarefaAberta: true })).toBe(
      "tarefa_ja_aberta",
    );
    expect(decideNoticeOfPortfolio({ donoId: "u-a", atendenteId: "u-b", tarefaAberta: false })).toBe(
      "cria_tarefa",
    );
  });

  it("with the customer talking to another salesperson, the handler creates ONE task for the owner", async () => {
    const createTaskInternal = vi.fn(
      async (
        db: unknown,
        order: { organizationId: string; atribuirA: unknown; contactId: string | null; origem: string },
      ) => ({ ok: true as const, tarefa_id: "tarefa-1", assigned_to: "u-a" }),
    );
    vi.doMock("@/lib/tarefas/criar-tarefa", () => ({ criarTarefaInterna: createTaskInternal }));

    const rows: Record<string, Array<Record<string, unknown>>> = {
      contacts: [{ id: "contato-1", organization_id: "org-1", carteira_user_id: "u-a", name: "Client" }],
      conversations: [{ id: "conv-1", organization_id: "org-1", assigned_to_user_id: "u-b" }],
      crm_tasks: [],
      user_organizations: [
        { user_id: "u-a", organization_id: "org-1", role: "agent", accepted_at: "2026-01-01", revoked_at: null },
      ],
    };
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => ({
        from: (table: string) => chain(table, rows[table] ?? []),
      }),
    }));


    vi.resetModules();

    const { avisoAoDonoDaCarteira: noticeToOwnerOfPortfolio } = await import(  MODULE_NOTICE);
    const r = await noticeToOwnerOfPortfolio.handle(event());
    expect(r.status).toBe("ok");
    expect(createTaskInternal).toHaveBeenCalledTimes(1);
    const orderLocal = createTaskInternal.mock.calls[0]![1];
    expect(orderLocal.atribuirA).toEqual({ usuario_id: "u-a" });
    expect(orderLocal.contactId).toBe("contato-1");
    vi.doUnmock("@/lib/tarefas/criar-tarefa");
    vi.doUnmock("@/lib/supabase/admin");
    vi.resetModules();
  });
});

describe("#2591 — slice 2: owner who left the team does not receive notice (rule 5)", () => {
  it("with the owner revoked, the handler does not create a task", async () => {
    const createTaskInternal = vi.fn(async () => ({ ok: true as const, tarefa_id: "t", assigned_to: "u-a" }));
    vi.doMock("@/lib/tarefas/criar-tarefa", () => ({ criarTarefaInterna: createTaskInternal }));
    const rows: Record<string, Array<Record<string, unknown>>> = {
      contacts: [{ id: "contato-1", organization_id: "org-1", carteira_user_id: "u-a", name: "Client" }],
      conversations: [{ id: "conv-1", organization_id: "org-1", assigned_to_user_id: "u-b" }],
      crm_tasks: [],
      user_organizations: [
        { user_id: "u-a", organization_id: "org-1", role: "agent", accepted_at: "2026-01-01", revoked_at: "2026-02-01" },
      ],
    };
    vi.doMock("@/lib/supabase/admin", () => ({
      createAdminClient: () => ({ from: (table: string) => chain(table, rows[table] ?? []) }),
    }));
    vi.resetModules();
    const { avisoAoDonoDaCarteira: noticeToOwnerOfPortfolio } = await import(  MODULE_NOTICE);
    const r = await noticeToOwnerOfPortfolio.handle(event());
    expect(r.status).toBe("skipped");
    expect(createTaskInternal).not.toHaveBeenCalled();
    vi.doUnmock("@/lib/tarefas/criar-tarefa");
    vi.doUnmock("@/lib/supabase/admin");
    vi.resetModules();
  });
});

describe("#2591 — slice 3: the new business is born with the owner", () => {
  it("the business insertion trigger exists and only acts when the business arrives without an owner", () => {
    const baseline = file("supabase/baseline.sql");
    expect(baseline, "sem gatilho, o negócio novo continua nascendo no rodízio").toContain(
      "trg_crm_lead_nasce_na_carteira on public.crm_leads",
    );


    const creation = baseline.indexOf("create or replace function public.fn_crm_lead_nasce_na_carteira");
    expect(creation, "a função do gatilho não está no schema").toBeGreaterThan(-1);
    const body = baseline.slice(creation, creation + 3500);


    expect(body).toMatch(/if new\.owner_user_id is not null or new\.owner_agent_id is not null then/);


    expect(body).toMatch(/if v_dono is null then\s*return new;/);
  });

  it("in 'Only yours' mode, creating a deal for another seller's customer is refused for a reason", async () => {
    const { recusaNegocioNaCarteiraDeOutro: refusalDealInPortfolioOfOther } = await import(  MODULE_DEAL);
    expect(
      refusalDealInPortfolioOfOther({
        modo: "own",
        criadorId: "u-b",
        donoDaCarteira: "u-a",
      }),
    ).toBe(true);

    expect(refusalDealInPortfolioOfOther({ modo: "own", criadorId: "u-b", donoDaCarteira: null })).toBe(false);

    expect(refusalDealInPortfolioOfOther({ modo: "own", criadorId: "u-a", donoDaCarteira: "u-a" })).toBe(false);

    expect(refusalDealInPortfolioOfOther({ modo: "all", criadorId: "u-b", donoDaCarteira: "u-a" })).toBe(false);
  });
});



function event() {
  return {
    id: "evento-1",
    organization_id: "org-1",
    event_type: "message.received",
    entity_kind: "message",
    entity_id: "msg-1",
    payload: { conversation_id: "conv-1", contact_id: "contato-1" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}


function chain(table: string, rows: Array<Record<string, unknown>>) {
  const filters: Record<string, unknown> = {};
  const resolveLocal = () => {
    const achadas = rows.filter((row) =>
      Object.entries(filters).every(([col, value]) => {
        if (Array.isArray(value)) return value.includes(row[col]);
        return row[col] === value;
      }),
    );
    return { data: achadas, error: null };
  };
  const builder = {
    select: () => builder,
    eq: (col: string, value: unknown) => {
      filters[col] = value;
      return builder;
    },
    in: (col: string, value: unknown) => {
      filters[col] = value;
      return builder;
    },
    limit: () => builder,
    maybeSingle: async () => {
      const { data, error } = resolveLocal();
      return { data: data[0] ?? null, error };
    },
    then: (
      resolve: (value: { data: Array<Record<string, unknown>>; error: null }) => unknown,
      reject?: (errorLocal: unknown) => unknown,
    ) => Promise.resolve(resolveLocal()).then(resolve, reject),
  };
  void table;
  return builder;
}
