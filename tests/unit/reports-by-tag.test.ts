import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/v1/reports/tags/route";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const USER = "22222222-2222-4222-8222-222222222222";

interface Conversation {
  id: string;
  organization_id: string;
  tags: string[];
  status: string;
  created_at: string;
  service_started_at?: string | null;
  service_closed_at?: string | null;
  awaiting_since: string | null;
  last_outbound_at: string | null;
}

type Filter = { col: string; op: "eq" | "gte" | "lt" | "is"; valor: unknown };

let table: Conversation[];
let readings: Array<{
  filtros: Filter[];
  alternativas: Filter[][];
  ordens: string[];
  de: number;
  ate: number;
}>;
let callsOfRpc: Array<{ nome: string; p_org: string | undefined }>;


function casada(value: unknown, target: unknown, op: Filter["op"]): boolean {
  if (op === "is") return (value ?? null) === target;
  const a = Date.parse(String(value));
  const b = Date.parse(String(target));
  const isData = !Number.isNaN(a) && !Number.isNaN(b);
  if (isData) {
    if (op === "eq") return a === b;
    if (op === "gte") return a >= b;
    return a < b;
  }
  if (op === "eq") return value === target;
  if (op === "gte") return String(value) >= String(target);
  return String(value) < String(target);
}

function alternativesOf(expr: string): Filter[][] {
  return [...expr.matchAll(/and\(([^)]*)\)/g)].map(([, inside]) =>
    inside!.split(",").map((term) => {
      const [col, op, ...rest] = term.split(".");
      const bruto = rest.join(".");
      return { col: col!, op: op as Filter["op"], valor: bruto === "null" ? null : bruto };
    }),
  );
}

const rowHome = (row: Conversation, filters: Filter[]) =>
  filters.every((f) => casada(row[f.col as keyof Conversation], f.valor, f.op));

function clientFalse() {
  return {
    async rpc(name: string, args: { p_org?: string }) {
      callsOfRpc.push({ nome: name, p_org: args.p_org });


      const used = new Set<string>();
      for (const conversation of table) {
        if (conversation.organization_id !== args.p_org) continue;
        for (const tag of conversation.tags) used.add(tag);
      }
      return { data: [...used].sort().map((tag) => ({ tag })), error: null };
    },
    from(name: string) {
      expect(name).toBe("conversations");
      const filters: Filter[] = [];
      const orders: string[] = [];
      let alternatives: Filter[][] = [];
      let ofValue = 0;
      let until = Number.MAX_SAFE_INTEGER;
      const chain = {
        select() {
          return chain;
        },
        eq(col: string, value: unknown) {
          filters.push({ col, op: "eq", valor: value });
          return chain;
        },
        gte(col: string, value: unknown) {
          filters.push({ col, op: "gte", valor: value });
          return chain;
        },
        lt(col: string, value: unknown) {
          filters.push({ col, op: "lt", valor: value });
          return chain;
        },
        or(expr: string) {
          alternatives = alternativesOf(expr);
          return chain;
        },
        order(col: string) {
          orders.push(col);
          return chain;
        },
        range(start: number, end: number) {
          ofValue = start;
          until = end;
          return chain;
        },
        then(resolve: (v: unknown) => unknown): Promise<unknown> {
          const target = table.filter(
            (row) =>
              rowHome(row, filters) &&
              (alternatives.length === 0 || alternatives.some((alt) => rowHome(row, alt))),
          );
          const ordered = [...target].sort((a, b) => {
            for (const column of orders) {
              const col = column as keyof Conversation;
              const x = a[col] ?? null;
              const y = b[col] ?? null;
              if (x === y) continue;
              return String(x) < String(y) ? 1 : -1;
            }
            return 0;
          });
          const page = ordered.slice(ofValue, Math.min(until + 1, ordered.length));
          readings.push({ filtros: [...filters], alternativas: alternatives, ordens: [...orders], de: ofValue, ate: until });
          return Promise.resolve(resolve({ data: page, error: null, count: target.length }));
        },
      };
      return chain;
    },
  };
}

async function report(query: string) {
  const answer = await GET(new NextRequest(`http://localhost/api/v1/reports/tags${query}`));
  const body = await answer.json();
  return { status: answer.status, corpo: body, data: body.data as Payload };
}

interface Payload {
  janela: { de: string; ate: string; tz: string };
  linhas: Array<{
    etiqueta: string;
    conversas: number;
    abertas: number;
    resolvidas: number;
    espera_media_segundos: number | null;
    fatia: number;
  }>;
  total_etiquetagens: number;
  sem_dados: boolean;
  motivo: string | null;
  truncado: boolean;
}

const rowOf = (d: Payload, label: string) => d.linhas.find((l) => l.etiqueta === label);

beforeEach(() => {
  vi.clearAllMocks();
  readings = [];
  callsOfRpc = [];
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "manager", name: "Org" },
    user: { id: USER, idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createClient).mockResolvedValue(clientFalse() as never);
  table = [];
});

describe("1) label without conversation in the period returns 0 — and does not disappear from the list", () => {
  beforeEach(() => {
    table = [
      {
        id: "c1",
        organization_id: ORG,
        tags: ["question"],
        status: "open",
        created_at: "2026-09-10T12:00:00Z",
        service_started_at: "2026-09-10T12:00:00Z",
        awaiting_since: "2026-09-10T12:00:00Z",
        last_outbound_at: null,
      },
      {
        id: "c2",
        organization_id: ORG,
        tags: ["question", "urgente"],
        status: "closed",
        created_at: "2026-09-12T09:00:00Z",
        service_started_at: "2026-09-12T09:00:00Z",

        awaiting_since: "2026-09-12T09:00:00Z",
        last_outbound_at: "2026-09-12T09:30:00Z",
      },

      {
        id: "c0",
        organization_id: ORG,
        tags: ["reclamação"],
        status: "closed",
        created_at: "2026-08-01T10:00:00Z",
        service_started_at: "2026-08-01T10:00:00Z",
        awaiting_since: "2026-08-01T10:00:00Z",
        last_outbound_at: "2026-08-01T10:05:00Z",
      },
    ];
  });

  it("⭐ the tag in use appears with conversations 0, it is not omitted", async () => {
    const { status, data } = await report("?de=2026-09-01&ate=2026-09-30");

    expect(status).toBe(200);
    expect(data.sem_dados).toBe(false);
    const complaint = rowOf(data, "reclamação");
    expect(
      complaint,
      "etiqueta em uso sumiu da lista quando não teve conversa no período — o gestor leria 'nunca reclamam' onde a resposta certa é 'zero neste período'",
    ).toBeDefined();
    expect(complaint!.conversas).toBe(0);
    expect(complaint!.abertas).toBe(0);
    expect(complaint!.resolvidas).toBe(0);
    expect(complaint!.fatia).toBe(0);


    expect(complaint!.espera_media_segundos).toBeNull();
  });

  it("the label with conversations in the period appears with their volume", async () => {
    const { data } = await report("?de=2026-09-01&ate=2026-09-30");

    expect(rowOf(data, "question")!.conversas).toBe(2);
    expect(rowOf(data, "urgente")!.conversas).toBe(1);
    expect(data.total_etiquetagens).toBe(3);
  });

  it("⭐ slices add up to 100 at most, even with two-tag conversation", async () => {
    const { data } = await report("?de=2026-09-01&ate=2026-09-30");

    const sum = data.linhas.reduce((s, l) => s + l.fatia, 0);
    expect(sum, "a barra fechou acima de 100% — arredondamento criou porcentagem").toBeLessThanOrEqual(100);
    expect(sum).toBeGreaterThan(0);

    expect(data.linhas[0]!.etiqueta).toBe("question");
  });

  it("the outcome is the state of the conversation, and open + resolved = volume", async () => {
    const { data } = await report("?de=2026-09-01&ate=2026-09-30");

    const doubt = rowOf(data, "question")!;
    expect(doubt.resolvidas).toBe(1);
    expect(doubt.abertas).toBe(1);
    for (const l of data.linhas) {
      expect(l.abertas + l.resolvidas, `${l.etiqueta}: desfecho não fecha o volume`).toBe(l.conversas);
    }
  });

  it("the wait tells what the customer expected from our response", async () => {
    const { data } = await report("?de=2026-09-01&ate=2026-09-30");



    expect(rowOf(data, "question")!.espera_media_segundos).toBeGreaterThanOrEqual(1800);
    expect(rowOf(data, "urgente")!.espera_media_segundos).toBe(1800);
  });
});

describe("2) empty period returns empty list", () => {
  beforeEach(() => {
    table = [
      {
        id: "c0",
        organization_id: ORG,
        tags: ["question"],
        status: "closed",
        created_at: "2026-08-01T10:00:00Z",
        service_started_at: "2026-08-01T10:00:00Z",
        awaiting_since: "2026-08-01T10:00:00Z",
        last_outbound_at: "2026-08-01T10:05:00Z",
      },
    ];
  });

  it("⭐ without any conversations with period tag: empty list + no_data", async () => {
    const { status, data } = await report("?de=2026-06-01&ate=2026-06-30");

    expect(status).toBe(200);
    expect(data.linhas, "período vazio devolveu linha de zeros com cara de relatório").toEqual([]);
    expect(data.sem_dados).toBe(true);
    expect(data.motivo).toBe("nenhuma_conversa_com_etiqueta_no_periodo");
    expect(data.total_etiquetagens).toBe(0);
  });

  it("organization with no tag in use also says no data", async () => {
    table = [];

    const { data } = await report("?de=2026-06-01&ate=2026-06-30");

    expect(data.linhas).toEqual([]);
    expect(data.sem_dados).toBe(true);
    expect(data.motivo).toBe("nenhuma_etiqueta_em_uso");
  });

  it("the list of requested labels that NONE exists is also without data", async () => {
    const { data } = await report("?de=2026-06-01&ate=2026-06-30&tags=que-nao-existe");

    expect(data.linhas).toEqual([]);
    expect(data.sem_dados).toBe(true);
  });
});

describe("3) the route does not leak conversation from another organization", () => {
  beforeEach(() => {
    table = [
      {
        id: "a1",
        organization_id: ORG,
        tags: ["question"],
        status: "open",
        created_at: "2026-09-10T12:00:00Z",
        service_started_at: "2026-09-10T12:00:00Z",
        awaiting_since: "2026-09-10T12:00:00Z",
        last_outbound_at: null,
      },
      {
        id: "b1",
        organization_id: OTHER_ORG,
        tags: ["sigilosa"],
        status: "open",
        created_at: "2026-09-11T12:00:00Z",
        service_started_at: "2026-09-11T12:00:00Z",
        awaiting_since: "2026-09-11T12:00:00Z",
        last_outbound_at: null,
      },
      {
        id: "b2",
        organization_id: OTHER_ORG,
        tags: ["question"],
        status: "open",
        created_at: "2026-09-13T12:00:00Z",
        service_started_at: "2026-09-13T12:00:00Z",
        awaiting_since: "2026-09-13T12:00:00Z",
        last_outbound_at: null,
      },
    ];
  });

  it("⭐ no label or volume from the neighboring organization reaches the answer", async () => {
    const { data } = await report("?de=2026-09-01&ate=2026-09-30");

    expect(
      data.linhas.map((l) => l.etiqueta),
      "etiqueta de outra organização apareceu no relatório",
    ).not.toContain("sigilosa");
    expect(rowOf(data, "question")!.conversas, "contou conversa do vizinho").toBe(1);
    expect(data.total_etiquetagens).toBe(1);
    expect(data.linhas).toHaveLength(1);
  });

  it("the dimension is also cropped: the function is called with the org of Who called", async () => {
    await report("?de=2026-09-01&ate=2026-09-30");

    expect(callsOfRpc).toEqual([{ nome: "fn_tags_de_conversa_em_uso", p_org: ORG }]);
    const orgFilter = readings[0]!.filtros.find((f) => f.col === "organization_id");
    expect(orgFilter, "a leitura não declarou o inquilino em voz alta").toEqual({
      col: "organization_id",
      op: "eq",
      valor: ORG,
    });
  });
});

describe("the window belongs to whoever reads it, and the request is validated", () => {
  beforeEach(() => {
    table = [
      {
        id: "c1",
        organization_id: ORG,
        tags: ["question"],
        status: "open",
        created_at: "2026-09-10T12:00:00Z",
        service_started_at: "2026-09-10T12:00:00Z",
        awaiting_since: "2026-09-10T12:00:00Z",
        last_outbound_at: null,
      },
    ];
  });

  it("⭐ with `tz` the window moves — it is proof that the spindle is honored", async () => {
    await report("?de=2026-09-01&ate=2026-09-30&tz=UTC");
    const startOf = (i: number) =>
      readings[i]!.alternativas[0]!.find((f) => f.col === "service_started_at" && f.op === "gte")!;
    const utc = startOf(0);

    await report("?de=2026-09-01&ate=2026-09-30&tz=America/Sao_Paulo");
    const brazil = startOf(1);


    expect(Date.parse(String(brazil.valor)) - Date.parse(String(utc.valor))).toBe(3 * 3600_000);
  });

  it("the answer declares the ruler next to the number (window + zone)", async () => {
    const { data } = await report("?de=2026-09-01&ate=2026-09-30&tz=America/Sao_Paulo");

    expect(data.janela).toEqual({
      de: "2026-09-01T03:00:00.000Z",
      ate: "2026-10-01T03:00:00.000Z",
      tz: "America/Sao_Paulo",
    });
  });

  it.each([
    ["?de=2026-09-30&ate=2026-09-01", 422, "The start date is after the end date."],
    ["?de=2026-01-01&ate=2026-09-30", 422, "covers at most 90"],
    ["?de=01/09/2026&ate=2026-09-30", 422, "Invalid query."],
    ["?tz=Marte/Cratera", 422, "Invalid query."],


    ["?de=2026-09-01&ate=2026-99-99", 422, "Invalid end date."],

    ["?de=2026-13-01&ate=2026-13-05", 422, "Invalid start date."],
  ])("%s is refused (%i)", async (query, status, excerpt) => {
    const r = await report(query);

    expect(r.status).toBe(status);
    expect(JSON.stringify(r.corpo)).toContain(excerpt);
  });

  it("request without any period uses the current month (default /reports/financeiro)", async () => {
    const { status, data } = await report("");

    const today = new Date().toISOString().slice(0, 10);
    expect(status).toBe(200);
    expect(data.janela.de, "o padrão não é o mês corrente").toBe(`${today.slice(0, 7)}-01T00:00:00.000Z`);


    expect(data.janela.ate.slice(0, 10)).toBe(
      new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10),
    );
  });
});

describe("reading does not add up to a partial page as if it were the total", () => {
  it("⭐ the reading cut-off arrives on the screen as `truncado`, never as an exact number", async () => {
    table = Array.from({ length: 10_500 }, (_, i) => ({
      id: `x${String(i).padStart(5, "0")}`,
      organization_id: ORG,
      tags: ["question"],
      status: "open",
      created_at: `2026-09-${String((i % 28) + 1).padStart(2, "0")}T10:00:00Z`,
      service_started_at: `2026-09-${String((i % 28) + 1).padStart(2, "0")}T10:00:00Z`,
      awaiting_since: "2026-09-01T10:00:00Z",
      last_outbound_at: null,
    }));

    const { data } = await report("?de=2026-09-01&ate=2026-09-30");

    expect(data.truncado, "a rota varreu tudo e não declarou corte").toBe(true);
    expect(data.linhas[0]!.conversas).toBe(10_000);
    expect(readings.length, "não paginou: leu uma página só e parou").toBe(10);
    expect(
      readings.every((l) => l.de >= 0 && l.ate - l.de + 1 <= 1000),
      "pediu além do teto que o servidor devolve",
    ).toBe(true);
  });
});

describe("the volume ruler is SERVICE, and the wait does not increase after it ends", () => {
  it("⭐ returning customers count in the period in which they returned, not in the period of the first conversation", async () => {


    table = [
      {
        id: "volta",
        organization_id: ORG,
        tags: ["reclamação"],
        status: "open",
        created_at: "2026-06-01T10:00:00Z",
        service_started_at: "2026-09-10T10:00:00Z",
        awaiting_since: "2026-09-10T10:00:00Z",
        last_outbound_at: "2026-09-10T10:10:00Z",
      },
    ];

    const setembro = await report("?de=2026-09-01&ate=2026-09-30");
    const june = await report("?de=2026-06-01&ate=2026-06-30");

    expect(
      rowOf(setembro.data, "reclamação")!.conversas,
      "o atendimento de setembro de um contato antigo sumiu do volume de setembro",
    ).toBe(1);

    expect(june.data.total_etiquetagens).toBe(0);
  });

  it("Stamped unattended thread (group) falls into created_at, does not disappear", async () => {
    table = [
      {
        id: "grupo",
        organization_id: ORG,
        tags: ["evento"],
        status: "open",
        created_at: "2026-09-05T10:00:00Z",
        service_started_at: null,
        awaiting_since: null,
        last_outbound_at: null,
      },
    ];

    const { data } = await report("?de=2026-09-01&ate=2026-09-30");

    expect(rowOf(data, "evento")!.conversas).toBe(1);
  });

  it("⭐ closed with 'thank you' without response ends the wait at closing", async () => {
    table = [
      {
        id: "fechada",
        organization_id: ORG,
        tags: ["question"],
        status: "closed",
        created_at: "2026-09-12T08:00:00Z",
        service_started_at: "2026-09-12T08:00:00Z",
        last_outbound_at: "2026-09-12T09:00:00Z",

        awaiting_since: "2026-09-12T09:05:00Z",
        service_closed_at: "2026-09-12T10:05:00Z",
      },
      {
        id: "fechada-sem-carimbo",
        organization_id: ORG,
        tags: ["question"],
        status: "closed",
        created_at: "2026-09-13T08:00:00Z",
        service_started_at: "2026-09-13T08:00:00Z",
        last_outbound_at: null,
        awaiting_since: "2026-09-13T08:00:00Z",
        service_closed_at: null,
      },
    ];

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
      const today = await report("?de=2026-09-01&ate=2026-09-30");
      vi.setSystemTime(new Date("2026-10-02T12:00:00Z"));
      const tomorrow = await report("?de=2026-09-01&ate=2026-09-30");


      expect(rowOf(today.data, "question")!.espera_media_segundos).toBe(3600);
      expect(
        rowOf(tomorrow.data, "question")!.espera_media_segundos,
        "a espera de uma conversa já encerrada cresceu com o relógio",
      ).toBe(3600);
    } finally {
      vi.useRealTimers();
    }
  });
});
