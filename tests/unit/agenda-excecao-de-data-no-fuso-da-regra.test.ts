import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { horariosLivresDaOrg, type ResultadoDaConsulta } from "@/lib/agenda/consulta";

/** O fuso da regra. Negativo, que é onde o dia UTC passa na frente do local. */
const TZ = "America/Sao_Paulo";
const ORG = "org-1";
const DONO = "dono-1";
const TIPO_ID = "11111111-1111-4111-8111-111111111111";

const DE = new Date("2026-09-17T00:00:00.000Z");
const ATE = new Date("2026-09-17T00:30:00.000Z");
/** 09:00 local do mesmo dia — antecedência satisfeita, relógio injetado. */
const AGORA = new Date("2026-09-16T12:00:00.000Z");

const DIA_BLOQUEADO = "2026-09-16";
const DIA_SEGUINTE = "2026-09-17";

const JANELA = [0, 1, 2, 3, 4, 5, 6].map((dow) => ({ dow, start: "09:00", end: "23:00" }));

interface Linha {
  [coluna: string]: unknown;
}

type Filtro = (linha: Linha) => boolean;

function clienteFalso(tabelas: Record<string, Linha[]>): SupabaseClient {
  function daTabela(tabela: string) {
    const filtros: Filtro[] = [];
    const linhas = () => (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
    const compara = (coluna: string, valor: unknown, ok: (a: string, b: string) => boolean) => {
      filtros.push((l) => ok(String(l[coluna]), String(valor)));
      return api;
    };
    const api = {
      select: () => api,
      eq: (coluna: string, valor: unknown) => {
        filtros.push((l) => l[coluna] === valor);
        return api;
      },
      gte: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a >= b),
      lte: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a <= b),
      lt: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a < b),
      gt: (coluna: string, valor: unknown) => compara(coluna, valor, (a, b) => a > b),
      maybeSingle: async () => ({ data: linhas()[0] ?? null, error: null }),
      // `then` é o que faz `await client.from(...).select(...).eq(...)` resolver a
      // lista — a coleta espera a cadeia dessa forma em quatro consultas.
      then: (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: linhas(), error: null }).then(resolve),
    };
    return api;
  }

  return {
    from: (tabela: string) => daTabela(tabela),
    rpc: async (fn: string) => {
      if (fn === "fn_google_coverage") return { data: false, error: null };
      if (fn === "fn_agenda_ocupacao_google_do_dono" || fn === "fn_agenda_conexoes_google_do_dono") {
        return { data: [], error: null };
      }
      throw new Error(`[duble] rpc não prevista: ${fn}`);
    },
  } as unknown as SupabaseClient;
}

/** As tabelas que a coleta lê, com a exceção de data no dia pedido. */
function tabelas(excecaoEm: string | null): Record<string, Linha[]> {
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
    // A grade do dia vem da jornada publicada (`JANELA`); quem BARRA é a exceção
    // de data — que é o objeto deste arquivo.
    attendant_availability: [
      { organization_id: ORG, user_id: DONO, schedule: { timezone: TZ, windows: JANELA } },
    ],
    calendar_availability_exceptions:
      excecaoEm === null
        ? []
        : [
            {
              organization_id: ORG,
              user_id: DONO,
              exception_date: excecaoEm,
              is_unavailable: true,
              start_minute: 0,
              end_minute: 1440,
            },
          ],
    calendar_appointments: [],
    calendar_connections: [],
    calendar_selected_external_events: [],
  };
}

function consultar(excecaoEm: string | null) {
  return horariosLivresDaOrg(clienteFalso(tabelas(excecaoEm)), ORG, {
    eventTypeId: TIPO_ID,
    ownerUserId: DONO,
    de: DE,
    ate: ATE,
    agora: AGORA,
  });
}

function exigirOk(resultado: ResultadoDaConsulta) {
  if (!resultado.ok) {
    throw new Error(`a coleta recusou: ${resultado.codigo} — ${resultado.motivoParaOperador}`);
  }
  return resultado;
}

describe("o duble filtra o que diz filtrar", () => {
  it("a faixa em dia UTC (17..17) NÃO alcança a exceção do dia 16", async () => {
    const client = clienteFalso(tabelas(DIA_BLOQUEADO));
    const faixaUtc = await client
      .from("calendar_availability_exceptions")
      .select("exception_date")
      .gte("exception_date", DIA_SEGUINTE)
      .lte("exception_date", DIA_SEGUINTE);
    expect((faixaUtc as unknown as { data: Linha[] }).data).toEqual([]);

    const faixaLarga = await client
      .from("calendar_availability_exceptions")
      .select("exception_date")
      .gte("exception_date", "2026-09-15")
      .lte("exception_date", DIA_SEGUINTE);
    expect((faixaLarga as unknown as { data: Linha[] }).data).toHaveLength(1);
  });
});

describe("exceção de data é buscada no dia local da regra", () => {
  it("dia inteiro bloqueado recusa o horário das 21:00 (00:00Z do dia seguinte)", async () => {
    const resultado = exigirOk(await consultar(DIA_BLOQUEADO));

    // A janela pedida (21:00–21:30 local) cai inteira no dia bloqueado: não
    // pode sobrar slot nenhum. Com a data UTC na coleta sobrava um.
    expect(resultado.slots).toEqual([]);
  });

  it("controle: a exceção do dia SEGUINTE não derruba o horário das 21:00", async () => {
    const resultado = exigirOk(await consultar(DIA_SEGUINTE));

    // Sem esta metade o teste acima passaria por "a grade nunca oferece nada".
    expect(resultado.slots.map((s) => s.inicio.toISOString())).toContain(
      "2026-09-17T00:00:00.000Z",
    );
  });

  it("sem exceção nenhuma o horário das 21:00 é oferecido", async () => {
    const resultado = exigirOk(await consultar(null));

    expect(resultado.slots.map((s) => s.inicio.toISOString())).toContain(
      "2026-09-17T00:00:00.000Z",
    );
  });
});
