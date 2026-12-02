import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { autorAindaTemAcesso, type AgendamentoParaEnvio } from "@/lib/agendamento-mensagem/envio";
import {
  LIMITE_MAXIMO,
  LIMITE_PADRAO,
  listarAgendamentosVisiveis,
  paginaDaConsulta,
  temMaisPagina,
  type AgendamentoDaLista,
} from "@/lib/agendamento-mensagem/lista";

function adminWith(bond: { role: string } | null, error: { message: string } | null = null) {
  const filters: string[] = [];
  const query = {
    select: () => query,
    eq: (c: string, v: string) => (filters.push(`${c}=${v}`), query),
    is: (c: string, v: null) => (filters.push(`${c} is ${String(v)}`), query),
    maybeSingle: async () => ({ data: bond, error: error }),
  };
  const admin = { from: (t: string) => (filters.push(`from ${t}`), query) };
  return { admin: admin as unknown as SupabaseClient, filtros: filters };
}

const AG: AgendamentoParaEnvio = {
  id: "a",
  organization_id: "org-1",
  contact_id: "c",
  channel_session_id: "s",
  created_by_user_id: "u-1",
  body: "oi",
};

describe("autorAindaTemAcesso", () => {
  it("asks for this person's ACTIVE membership in this organization", async () => {
    const { admin, filtros: filters } = adminWith({ role: "agent" });
    await autorAindaTemAcesso(admin, AG);
    expect(filters).toEqual(["from user_organizations", "organization_id=org-1", "user_id=u-1", "revoked_at is null"]);
  });

  it("attendant, manager and admin continue sending", async () => {
    for (const role of ["agent", "manager", "admin"]) {
      expect(await autorAindaTemAcesso(adminWith({ role }).admin, AG)).toBe(true);
    }
  });

  it("without active employment (left the company) or read-only, does not send", async () => {
    expect(await autorAindaTemAcesso(adminWith(null).admin, AG)).toBe(false);
    expect(await autorAindaTemAcesso(adminWith({ role: "viewer" }).admin, AG)).toBe(false);
  });

  it("deleted account (null created_by) does not send", async () => {
    expect(await autorAindaTemAcesso(adminWith({ role: "admin" }).admin, { ...AG, created_by_user_id: null })).toBe(false);
  });

  it("failed reading does not become 'has access' — launches and the round tries again", async () => {
    await expect(autorAindaTemAcesso(adminWith(null, { message: "boom" }).admin, AG)).rejects.toThrow("leitura_do_vinculo_falhou");
  });
});

type RowCrua = AgendamentoDaLista & { organization_id: string; created_by_user_id: string | null };

const OTHER_ATTENDANT = "u-outro";
const MANAGER = "u-gestor";

const SEND_OF_MANAGER: RowCrua = {
  id: "ag-do-gestor",
  organization_id: "org-1",
  conversation_id: "conv-do-gestor",
  created_by_user_id: MANAGER,
  contact_id: "contato-1",
  title: null,
  body: "oi do gestor",
  scheduled_at: "2026-11-14T12:00:00.000Z",
  status: "agendada",
  se_desconectado: "esperar",
  motivo: null,
  created_at: "2026-11-13T10:00:00.000Z",
  mensagem: null,
  contato: { name: "Ana", phone_number: "5511999990000" },
};


const SEND_OF_OTHER: RowCrua = {
  ...SEND_OF_MANAGER,
  id: "ag-do-outro",
  conversation_id: "conv-do-outro-atendente",
  created_by_user_id: OTHER_ATTENDANT,
  body: "oi do colega",
  scheduled_at: "2026-11-14T13:00:00.000Z",
  contato: { name: "Bruno", phone_number: "5511988887777" },
};


const SEND_OUT_OF_SCOPE: RowCrua = {
  ...SEND_OF_MANAGER,
  id: "ag-fora",
  conversation_id: "conv-de-outra-equipe",
  created_by_user_id: OTHER_ATTENDANT,
  body: "oi de outra equipe",
  scheduled_at: "2026-11-14T14:00:00.000Z",
};

function sessionWithRls(rows: RowCrua[], visible: Set<string>) {
  const orders: string[] = [];
  let org: string | null = null;
  let author: string | null = null;
  let window: [number, number] = [0, Number.MAX_SAFE_INTEGER];


  let descendente = false;


  const scope = () => rows.filter((l) => l.organization_id === org && visible.has(l.conversation_id));
  const answered = () => {
    const base = scope().filter((l) => author === null || l.created_by_user_id === author);
    const sign = descendente ? -1 : 1;
    const ordenadas = [...base].sort(
      (a, b) => sign * (a.scheduled_at.localeCompare(b.scheduled_at) || a.id.localeCompare(b.id)),
    );
    return { data: ordenadas.slice(window[0], window[1] + 1), error: null, count: base.length };
  };

  const query = {
    select: (columns: string, options?: { count?: string }) => {
      orders.push(`select count=${options?.count ?? "sem"}`);
      return query;
    },
    eq: (column: string, value: string) => {
      if (column === "organization_id") org = value;
      if (column === "created_by_user_id") author = value;
      orders.push(`${column}=${value}`);
      return query;
    },
    order: (column: string, options?: { ascending?: boolean }) => {
      if (column === "scheduled_at") descendente = options?.ascending === false;
      orders.push(`order ${column} ${options?.ascending === false ? "desc" : "asc"}`);
      return query;
    },
    range: (start: number, end: number) => {
      window = [start, end];
      orders.push(`range ${start}..${end}`);
      return Promise.resolve(answered());
    },
  };
  const session = { from: (table: string) => (orders.push(`from ${table}`), query) };
  return { sessao: session as unknown as SupabaseClient, pedidos: orders };
}

const VISIBLE_OF_MANAGER = new Set(["conv-do-gestor", "conv-do-outro-atendente"]);

describe("listVisible Schedules — 'Show all' crosses the company through the conversation", () => {
  it("the manager sees the shipment that ANOTHER attendant scheduled in a team conversation", async () => {
    const { sessao: session } = sessionWithRls([SEND_OF_MANAGER, SEND_OF_OTHER], VISIBLE_OF_MANAGER);
    const { linhas: rows } = await listarAgendamentosVisiveis(session, {
      organizationId: "org-1",
      limite: LIMITE_PADRAO,
      deslocamento: 0,
    });
    expect(rows.map((l) => l.id)).toContain("ag-do-outro");
    expect(rows.map((l) => l.id)).toContain("ag-do-gestor");

    expect(rows.find((l) => l.id === "ag-do-outro")?.contato?.name).toBe("Bruno");
  });

  it("the conversation outside the manager's scope DOES NOT appear — neither on the line nor in the count", async () => {
    const { sessao: session } = sessionWithRls(
      [SEND_OF_MANAGER, SEND_OF_OTHER, SEND_OUT_OF_SCOPE],
      VISIBLE_OF_MANAGER,
    );
    const { linhas: rows, total } = await listarAgendamentosVisiveis(session, {
      organizationId: "org-1",
      limite: LIMITE_PADRAO,
      deslocamento: 0,
    });
    expect(rows.map((l) => l.id)).not.toContain("ag-fora");
    expect(total).toBe(2);
  });

  it("does not filter by author: it is the RLS of the conversation that decides, not the `created_by_user_id`", async () => {
    const { sessao: session, pedidos: orders } = sessionWithRls([SEND_OF_MANAGER, SEND_OF_OTHER], VISIBLE_OF_MANAGER);
    await listarAgendamentosVisiveis(session, { organizationId: "org-1", limite: LIMITE_PADRAO, deslocamento: 0 });
    expect(orders.some((p) => p.startsWith("created_by_user_id="))).toBe(false);
  });

  it("page with explicit limit and counts the total BEFORE cutting the page", async () => {
    const { sessao: session, pedidos: orders } = sessionWithRls([SEND_OF_MANAGER, SEND_OF_OTHER], VISIBLE_OF_MANAGER);
    const first = await listarAgendamentosVisiveis(session, { organizationId: "org-1", limite: 1, deslocamento: 0 });
    expect(orders).toContain("range 0..0");
    expect(orders).toContain("select count=exact");
    expect(first.total).toBe(2);


    expect(orders).toContain("order scheduled_at desc");
    expect(first.linhas.map((l) => l.id)).toEqual(["ag-do-outro"]);

    const second = await listarAgendamentosVisiveis(session, { organizationId: "org-1", limite: 1, deslocamento: 1 });
    expect(orders).toContain("range 1..1");
    expect(second.linhas.map((l) => l.id)).toEqual(["ag-do-gestor"]);
    expect(temMaisPagina(1, second.linhas.length, second.total, 1)).toBe(false);
  });
});

describe("pageDaConsulta — the limit ceiling is up to the server", () => {
  const params = (q: Record<string, string>) => ({ get: (name: string) => q[name] ?? null });

  it("The standard applies when the order does not have a limit", () => {
    expect(paginaDaConsulta(params({}))).toEqual({ limite: LIMITE_PADRAO, deslocamento: 0 });
  });

  it("the limit does not go beyond the ceiling, and garbage/zero/negative falls into the pattern", () => {
    expect(paginaDaConsulta(params({ limit: "999" })).limite).toBe(LIMITE_MAXIMO);
    expect(paginaDaConsulta(params({ limit: "0" })).limite).toBe(LIMITE_PADRAO);
    expect(paginaDaConsulta(params({ limit: "-3" })).limite).toBe(LIMITE_PADRAO);
    expect(paginaDaConsulta(params({ limit: "abc" })).limite).toBe(LIMITE_PADRAO);
  });

  it("negative offset becomes 0 and valid offset passes", () => {
    expect(paginaDaConsulta(params({ offset: "-7" })).deslocamento).toBe(0);
    expect(paginaDaConsulta(params({ offset: "7" })).deslocamento).toBe(7);
  });
});
