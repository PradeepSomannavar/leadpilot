
type Filters = Record<string, unknown>;

export interface LinhaSatisfacao {
  id: string;
  organization_id: string;
  conversation_id: string;
  contact_id: string | null;
  status: "aguardando" | "respondida" | "sem_nota";
  nota?: number | null;
  perguntado_em?: string;
  expira_em?: string;
  respondido_em?: string | null;
  mensagem_da_resposta_id?: string | null;
}


export interface MensagemDaConversa {
  id: string;
  organization_id: string;
  conversation_id: string;
  direction: "inbound" | "outbound";
  sent_at: string;
  metadata?: Record<string, unknown> | null;
}

export interface EstadoDoBanco {
  settings: Record<string, unknown>;

  contato: { is_blocked: boolean; is_personal: boolean } | null;
  mensagens: MensagemDaConversa[];
  pedidos: LinhaSatisfacao[];
  atualizacoes: Array<{ tabela: string; filtros: Filters; valores: Filters }>;
  rpcs: Array<{ nome: string; args: Filters }>;
  erroDeInsert: { tabela: string; code: string } | null;
}

export interface DuploDeBanco {
  client: never;
  estado: EstadoDoBanco;
}

function home(row: Record<string, unknown>, filters: Filters): boolean {
  return Object.entries(filters).every(([key, value]) => row[key] === value);
}

export function bancoFake(initial: {
  settings?: Record<string, unknown>;
  contato?: { is_blocked: boolean; is_personal: boolean } | null;
  mensagens?: MensagemDaConversa[];
  pedidos?: LinhaSatisfacao[];
} = {}): DuploDeBanco {
  const state: EstadoDoBanco = {
    settings: initial.settings ?? {},
    contato: initial.contato === undefined ? { is_blocked: false, is_personal: false } : initial.contato,
    mensagens: [...(initial.mensagens ?? [])],
    pedidos: [...(initial.pedidos ?? [])],
    atualizacoes: [],
    rpcs: [],
    erroDeInsert: null,
  };

  let sequence = 0;
  const newId = (prefix: string) => `${prefix}-${++sequence}`;

  function resolves(
    table: string,
    op: "select" | "insert" | "update",
    values: Filters,
    filters: Filters,
    maioresThat: Record<string, string>,
  ): {
    data: unknown;
    error: { code?: string; message: string } | null;
  } {
    if (state.erroDeInsert && state.erroDeInsert.tabela === table && op === "insert") {
      const error = state.erroDeInsert;
      state.erroDeInsert = null;
      return { data: null, error: { code: error.code, message: "erro simulado" } };
    }

    if (table === "organizations") {
      if (op === "update") {
        state.settings = values.settings as Record<string, unknown>;
        return { data: { id: "org", settings: state.settings }, error: null };
      }
      return { data: { settings: state.settings }, error: null };
    }

    if (table === "contacts") return { data: state.contato, error: null };

    if (table === "messages") {
      const list = state.mensagens.filter(
        (m) =>
          home(m as unknown as Record<string, unknown>, filters) &&
          Object.entries(maioresThat).every(
            ([column, value]) => String((m as unknown as Record<string, unknown>)[column]) > value,
          ),
      );
      return { data: list, error: null };
    }

    if (table === "satisfacao_do_atendimento") {
      if (op === "insert") {
        const conversation = values.conversation_id as string;
        const open = state.pedidos.some(
          (p) => p.conversation_id === conversation && p.status === "aguardando",
        );
        if (open) {

          return { data: null, error: { code: "23505", message: "duplicate key value" } };
        }
        const row: LinhaSatisfacao = {
          id: newId("pedido"),
          organization_id: values.organization_id as string,
          conversation_id: conversation,
          contact_id: (values.contact_id as string | null) ?? null,
          status: "aguardando",
          perguntado_em: values.perguntado_em as string,
          expira_em: values.expira_em as string,
        };
        state.pedidos.push(row);
        return { data: { id: row.id }, error: null };
      }
      if (op === "update") {
        const target = state.pedidos.filter((p) => home(p as unknown as Record<string, unknown>, filters));
        const row = target[0];
        if (!row) return { data: null, error: null };
        Object.assign(row, values);
        state.atualizacoes.push({ tabela: table, filtros: filters, valores: values });
        return { data: { id: row.id }, error: null };
      }
      const find = state.pedidos.find((p) => home(p as unknown as Record<string, unknown>, filters));
      return { data: find ?? null, error: null };
    }

    return { data: null, error: null };
  }

  function constructor(table: string) {
    let op: "select" | "insert" | "update" = "select";
    let values: Filters = {};
    const filters: Filters = {};
    const maioresThat: Record<string, string> = {};

    const finish = () => resolves(table, op, values, filters, maioresThat);

    const api: Record<string, unknown> = {
      select: () => api,
      insert: (row: Filters) => {
        op = "insert";
        values = row;
        return api;
      },
      update: (row: Filters) => {
        op = "update";
        values = row;
        return api;
      },
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return api;
      },
      gt: (column: string, value: string) => {
        maioresThat[column] = value;
        return api;
      },
      order: () => api,
      limit: () => api,
      maybeSingle: async () => finish(),
      single: async () => finish(),
      then: (resolvesLocal: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve(finish()).then(resolvesLocal, reject),
    };
    return api;
  }

  const client = {
    from: (table: string) => constructor(table),
    rpc: async (name: string, args: Filters = {}) => {
      state.rpcs.push({ nome: name, args });
      if (name === "fn_satisfacao_fechar_vencidas") {
        const org = args.p_org as string | null;
        const expired = state.pedidos.filter(
          (p) =>
            p.status === "aguardando" &&
            (!org || p.organization_id === org) &&
            new Date(p.expira_em ?? 0).getTime() < Date.now(),
        );
        for (const order of expired) order.status = "sem_nota";
        return { data: expired.length, error: null };
      }
      if (name === "fn_satisfacao_resumo") {
        const org = args.p_org as string;
        const ofOrg = state.pedidos.filter((p) => p.organization_id === org);
        const answered = ofOrg.filter((p) => p.status === "respondida");
        const sum = answered.reduce((total, p) => total + (p.nota ?? 0), 0);
        return {
          data: {
            respostas: answered.length,
            pedidos: ofOrg.length,
            sem_nota: ofOrg.filter((p) => p.status === "sem_nota").length,
            aguardando: ofOrg.filter((p) => p.status === "aguardando").length,
            media: answered.length ? Math.round((sum / answered.length) * 100) / 100 : null,
            notas: {},
          },
          error: null,
        };
      }
      return { data: null, error: null };
    },
  };

  return { client: client as never, estado: state };
}
