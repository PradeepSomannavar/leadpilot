import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

const { horariosLivresDaOrg } = await import("@/lib/agenda/consulta");

const TZ = "America/Sao_Paulo";
const ORG = "org-1";
const DONO = "dono-1";
const TIPO_ID = "11111111-1111-4111-8111-111111111111";

/** 21:00 do dia 16 em São Paulo (00:00Z do dia 17) — a janela pedida. */
const DE = new Date("2026-09-17T00:00:00.000Z");
const ATE = new Date("2026-09-17T00:30:00.000Z");
const AGORA = new Date("2026-09-16T12:00:00.000Z");

/** O compromisso pessoal do dono, no Google, encostando na janela pedida. */
const EVENTO = { de: "2026-09-16T23:30:00.000Z", ate: "2026-09-17T00:30:00.000Z" };

interface Linha {
  [coluna: string]: unknown;
}

const valorDaColuna = (linha: Linha, coluna: string): unknown =>
  coluna.split(".").reduce<unknown>((acc, parte) => (acc as Linha | undefined)?.[parte], linha);

type Filtro = (linha: Linha) => boolean;

function clienteFalso(tabelas: Record<string, Linha[]>, veConexao: boolean): SupabaseClient {
  const escondidas = new Set(veConexao ? [] : ["calendar_connections", "calendar_selected_external_events"]);
  function daTabela(tabela: string) {
    const filtros: Filtro[] = [];
    const linhas = () =>
      (escondidas.has(tabela) ? [] : (tabelas[tabela] ?? [])).filter((l) => filtros.every((f) => f(l)));
    const compara = (coluna: string, valor: unknown, ok: (a: string, b: string) => boolean) => {
      filtros.push((l) => ok(String(valorDaColuna(l, coluna)), String(valor)));
      return api;
    };
    const api = {
      select: () => api,
      eq: (coluna: string, valor: unknown) => {
        filtros.push((l) => valorDaColuna(l, coluna) === valor);
        return api;
      },
      gte: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a >= b),
      lte: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a <= b),
      lt: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a < b),
      gt: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a > b),
      maybeSingle: async () => ({ data: linhas()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: linhas(), error: null }).then(resolve),
    };
    return api;
  }

  async function rpc(fn: string, args: { p_org: string; p_owner: string; p_de: string; p_ate: string }) {
    if (fn === "fn_agenda_ocupacao_google_do_dono") {
      const ocupam = (tabelas.calendar_selected_external_events ?? []).filter(
        (l) =>
          l.organization_id === args.p_org &&
          valorDaColuna(l, "calendar_connections.user_id") === args.p_owner &&
          String(l.starts_at) < args.p_ate &&
          String(l.ends_at) > args.p_de,
      );
      return {
        data: ocupam.map((l) => ({
          starts_at: l.starts_at,
          ends_at: l.ends_at,
          transparency: l.transparency,
          status: l.status,
          connection_status: valorDaColuna(l, "calendar_connections.status"),
        })),
        error: null,
      };
    }
    if (fn === "fn_agenda_conexoes_google_do_dono") {
      const doDono = (tabelas.calendar_connections ?? []).filter(
        (l) => l.organization_id === args.p_org && l.user_id === args.p_owner,
      );
      return { data: doDono.map((l) => ({ status: l.status, last_sync_at: l.last_sync_at })), error: null };
    }
    if (fn === "fn_google_coverage") return { data: false, error: null };
    throw new Error(`[dublê] rpc não prevista: ${fn}`);
  }

  return { from: (tabela: string) => daTabela(tabela), rpc } as unknown as SupabaseClient;
}

/** As tabelas que a coleta lê; `comGoogle` diz se o dono tem compromisso no Google. */
function tabelas(comGoogle: boolean): Record<string, Linha[]> {
  const conexao = {
    organization_id: ORG,
    user_id: DONO,
    status: "connected",
    last_sync_at: "2026-09-16T11:00:00.000Z",
  };
  const evento = {
    organization_id: ORG,
    starts_at: EVENTO.de,
    ends_at: EVENTO.ate,
    transparency: "opaque",
    status: "confirmed",
    // O embed `calendar_connections!inner(user_id, status)`, como o PostgREST
    // entrega. Quem decide se a SESSÃO vê esta linha é `veConexao`.
    calendar_connections: { user_id: DONO, status: "connected" },
  };

  return {
    calendar_event_types: [
      {
        id: TIPO_ID,
        organization_id: ORG,
        name: "Consultation",
        is_active: true,
        duration_minutes: 30,
        buffer_before_minutes: 0,
        buffer_after_minutes: 0,
        minimum_notice_minutes: 0,
        slot_interval_minutes: 30,
        booking_window_days: 365,
        default_owner_user_id: DONO,
      },
    ],
    // Na AGENDA, `windows` vazio é "nada publicado" — jornada de verdade aqui.
    attendant_availability: [
      {
        organization_id: ORG,
        user_id: DONO,
        schedule: {
          timezone: TZ,
          windows: [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, start: "09:00", end: "23:00" })),
        },
      },
    ],
    calendar_availability_exceptions: [],
    calendar_appointments: [],
    calendar_connections: [conexao],
    calendar_selected_external_events: comGoogle ? [evento] : [],
  };
}

describe("a ocupação do Google do dono barra a marcação de quem não enxerga a conexão", () => {
  it("Atendente (RLS esconde a conexão): o compromisso do Google do dono recusa o horário", async () => {
    // A sessão do Atendente não enxerga a conexão; a função responde pela agenda.
    const resultado = await horariosLivresDaOrg(clienteFalso(tabelas(true), false), ORG, {
      eventTypeId: TIPO_ID,
      ownerUserId: DONO,
      de: DE,
      ate: ATE,
      agora: AGORA,
    });

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.slots.map((s) => s.inicio.toISOString())).toEqual([
      "2026-09-17T00:30:00.000Z",
    ]);
  });

  it("o dono consultando recebe a MESMA resposta — a ocupação não depende de quem pergunta", async () => {
    const resultado = await horariosLivresDaOrg(clienteFalso(tabelas(true), true), ORG, {
      eventTypeId: TIPO_ID,
      ownerUserId: DONO,
      de: DE,
      ate: ATE,
      agora: AGORA,
    });

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    // Mesma lista do caso anterior, com o cliente de sessão enxergando o evento:
    // a resposta não muda com quem pergunta.
    expect(resultado.slots.map((s) => s.inicio.toISOString())).toEqual([
      "2026-09-17T00:30:00.000Z",
    ]);
  });

  it("controle: sem compromisso no Google o horário das 21:00 é oferecido", async () => {
    const resultado = await horariosLivresDaOrg(clienteFalso(tabelas(false), false), ORG, {
      eventTypeId: TIPO_ID,
      ownerUserId: DONO,
      de: DE,
      ate: ATE,
      agora: AGORA,
    });

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    // Sem esta metade, o teste acima passaria por "a grade nunca oferece nada".
    expect(resultado.slots.map((s) => s.inicio.toISOString())).toContain(
      "2026-09-17T00:00:00.000Z",
    );
  });
  it("a leitura das CONEXÕES também sai pela função: o Atendente vê a agenda do dono que nunca foi lida", async () => {
    const t = tabelas(false);
    const [conexao] = t.calendar_connections ?? [];
    expect(conexao, "o cenário precisa de uma conexão do dono").toBeDefined();
    t.calendar_connections = [{ ...conexao, last_sync_at: null }];
    const resultado = await horariosLivresDaOrg(clienteFalso(t, false), ORG, {
      eventTypeId: TIPO_ID,
      ownerUserId: DONO,
      de: DE,
      ate: ATE,
      agora: AGORA,
    });

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.agendaExternaNuncaLida).toBe(true);
  });
});
