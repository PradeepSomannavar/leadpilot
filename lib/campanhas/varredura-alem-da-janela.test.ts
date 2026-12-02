import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { info: () => undefined, warn: () => undefined, error: () => undefined } }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/agent-engine/pacing/store", () => ({
  loadChannelKnobs: async () => ({ knobs: { timezone: "America/Sao_Paulo" }, numberActivatedAt: null }),
  loadPacingState: async () => {
    throw new Error("a rodada deste teste não chega ao rodízio");
  },
  recordSend: async () => undefined,
}));

import {
  CAMPANHAS_POR_PAGINA,
  NUMEROS_POR_RODADA,
  PAGINAS_POR_RODADA,
  rodarUmaRodadaDeCampanha,
} from "@/lib/campanhas/rodada";

type Row = Record<string, unknown>;

const NOW = new Date("2026-10-20T14:00:00.000Z");
const TODAY_EARLY = "2026-10-20T12:37:00.000Z";

function fakeAdmin(tables: Record<string, Row[]>) {
  const queries = { campaigns: 0 };

  const condition = (text: string) => {
    const first = text.indexOf(".");
    const second = text.indexOf(".", first + 1);
    const column = text.slice(0, first);
    const operator = text.slice(first + 1, second);
    const value = text.slice(second + 1);
    switch (operator) {
      case "eq":
        return (l: Row) => String(l[column]) === value;
      case "gt":
        return (l: Row) => l[column] != null && String(l[column]) > value;
      case "gte":
        return (l: Row) => l[column] != null && String(l[column]) >= value;
      case "lt":
        return (l: Row) => l[column] != null && String(l[column]) < value;
      case "lte":
        return (l: Row) => l[column] != null && String(l[column]) <= value;
      case "is":
        return (l: Row) => (value === "null" ? l[column] == null : String(l[column]) === value);
      case "in": {
        const values = value.replace(/^\(|\)$/g, "").split(",");
        return (l: Row) => values.includes(String(l[column]));
      }
      default:
        throw new Error(`fake: operador «${operator}» não implementado em «${text}»`);
    }
  };


  const disjunction = (expression: string): Array<(l: Row) => boolean> => {
    const parts: string[] = [];
    let depth = 0;
    let current = "";
    for (const character of expression) {
      if (character === "(") depth += 1;
      if (character === ")") depth -= 1;
      if (character === "," && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
      current += character;
    }
    if (current !== "") parts.push(current);
    return parts.map((part) => {
      const clean = part.trim();
      if (clean.startsWith("and(") && clean.endsWith(")")) {
        const internal = disjunction(clean.slice(4, -1));
        return (l: Row) => internal.every((f) => f(l));
      }
      return condition(clean);
    });
  };

  const from = (table: string) => {
    const filters: Array<(l: Row) => boolean> = [];
    const order: Array<{ coluna: string; asc: boolean }> = [];
    let limit: number | null = null;
    let start = 0;
    let patch: Row | null = null;

    let scan = false;
    const resolve = () => {
      if (table === "campaigns" && scan) queries.campaigns += 1;
      let rows = (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
      if (order.length > 0) {
        rows = [...rows].sort((a, b) => {
          for (const { coluna: column, asc } of order) {
            const va = String(a[column] ?? "");
            const vb = String(b[column] ?? "");
            if (va === vb) continue;
            return (asc ? 1 : -1) * (va < vb ? -1 : 1);
          }
          return 0;
        });
      }
      const end = limit === null ? undefined : start + limit;
      rows = rows.slice(start, end);
      if (patch) for (const l of rows) Object.assign(l, patch);
      return { data: rows, error: null, count: rows.length };
    };
    const b: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, method) {
          switch (method) {
            case "then":
              return (ok: (v: unknown) => unknown) => Promise.resolve(resolve()).then(ok);
            case "maybeSingle":
              return async () => ({ data: resolve().data[0] ?? null, error: null });
            case "update":
              return (p: Row) => ((patch = p), b);
            case "eq":
              return (column: string, value: unknown) => {
                if (column === "organizations.status") {
                  filters.push((l) => (l.organizations as Row).status === value);
                } else {
                  if (column === "status" && value === "running") scan = true;
                  filters.push((l) => l[column] === value);
                }
                return b;
              };
            case "in":
              return (column: string, values: unknown[]) => (filters.push((l) => values.includes(l[column])), b);
            case "or":
              return (expression: string) => {
                const alternatives = disjunction(expression);
                filters.push((l) => alternatives.some((f) => f(l)));
                return b;
              };
            case "order":
              return (column: string, options?: { ascending?: boolean }) => {
                order.push({ coluna: column, asc: options?.ascending !== false });
                return b;
              };
            case "limit":
              return (n: number) => ((limit = n), b);
            case "range":
              return (from: number, until: number) => ((start = from), (limit = until - from + 1), b);
            case "upsert":

              return (p: Row, _options?: { onConflict?: string }) => {
                const rows = (tables[table] ??= []);
                const existing = rows.find((l) => l.consumer === p.consumer);
                if (existing) Object.assign(existing, p);
                else rows.push({ ...p });
                return Promise.resolve({ data: [p], error: null });
              };
            default:
              return () => b;
          }
        },
      },
    );
    return b;
  };
  return { admin: { from: from } as never, consultas: queries };
}

const campaign = (id: string, startedAt: string, dailyLimit: number | null, channel = "canal-unico"): Row => ({
  id,
  organization_id: "org-1",
  channel_session_id: channel,
  name: id,
  message_body: "oi",
  content_version: 1,
  intervalo_segundos: null,
  janela_inicio_hora: null,
  janela_fim_hora: null,
  teto_diario: dailyLimit,
  teto_horario: null,
  status: "running",
  started_at: startedAt,
  organizations: { status: "active" },
});

const contact = (id: string, blocked = false): Row => ({
  id,
  name: "Ana",
  display_name: null,
  phone_number: `+5511900${id.replace(/\D/g, "").padStart(6, "0").slice(-6)}`,
  is_blocked: blocked,
  is_personal: false,
  is_anonymized: false,
  consent: null,
});

function scenarioOfIssue() {
  const awaiting = Array.from({ length: 30 }, (_, i) =>
    campaign(`espera${String(i).padStart(2, "0")}`, new Date(Date.parse(TODAY_EARLY) + i * 1000).toISOString(), 1),
  );
  const next = campaign("seguinte", "2026-10-20T13:00:00.000Z", null);
  const recipients: Row[] = awaiting.flatMap((c, i) => [
    {
      id: `${c.id}-enviado`,
      campaign_id: c.id,
      status: "sent",
      sent_at: TODAY_EARLY,
      contact_id: `ct-${i}-enviado`,
      contacts: contact(`ct-${i}-enviado`),
    },
    {
      id: `${c.id}-pendente`,
      campaign_id: c.id,
      status: "pending",
      sent_at: null,
      contact_id: `ct-${i}-pendente`,
      contacts: contact(`ct-${i}-pendente`),
    },
  ]);
  const pendingNext: Row = {
    id: "r-seguinte",
    campaign_id: next.id,
    status: "pending",
    sent_at: null,
    contact_id: "ct-seguinte",
    contacts: contact("ct-seguinte", true),
  };
  return {
    tabelas: { campaigns: [...awaiting, next], campaign_recipients: [...recipients, pendingNext] },
    pendenteSeguinte: pendingNext,
  };
}

describe("round scan beyond the first window (#4495)", () => {
  it("⭐ first 30 campaigns held by their own pacing do not prevent evaluating the 31st", async () => {
    const { tabelas: tables, pendenteSeguinte: pendingNext } = scenarioOfIssue();
    const { admin } = fakeAdmin(tables);

    const r = await rodarUmaRodadaDeCampanha(admin, NOW);


    expect(r.detalhe.match(/ritmo:teto_diario/g)).toHaveLength(30);
    expect(r.enviadas).toBe(0);

    expect(r.detalhe).toContain("seguinte:pulado:opt_out");
    expect(pendingNext.status).toBe("opted_out");
    expect(r.pulados).toBe(1);
  });

  it("⭐ scan stops at the number limit: full first page, no additional read", async () => {
    const howMany = CAMPANHAS_POR_PAGINA + 3;
    const campaignsLocal = Array.from({ length: howMany }, (_, i) =>
      campaign(`c${String(i).padStart(2, "0")}`, new Date(Date.parse(TODAY_EARLY) + i * 1000).toISOString(), null, `canal-${i}`),
    );
    const recipients: Row[] = campaignsLocal.map((c, i) => ({
      id: `r-${i}`,
      campaign_id: c.id,
      status: "pending",
      sent_at: null,
      contact_id: `ct-${i}`,
      contacts: contact(`ct-${i}`, true),
    }));
    const { admin, consultas: queries } = fakeAdmin({ campaigns: campaignsLocal, campaign_recipients: recipients });

    const r = await rodarUmaRodadaDeCampanha(admin, NOW);


    expect(r.pulados).toBe(NUMEROS_POR_RODADA);
    expect(r.detalhe.match(/pulado:opt_out/g)).toHaveLength(NUMEROS_POR_RODADA);

    expect(queries.campaigns).toBe(1);
  });

  it("⭐ page budget bounds tick cost and the round reports reaching the scan limit", async () => {
    const howMany = CAMPANHAS_POR_PAGINA * PAGINAS_POR_RODADA + 5;
    const campaignsLocal = Array.from({ length: howMany }, (_, i) =>
      campaign(`e${String(i).padStart(3, "0")}`, new Date(Date.parse(TODAY_EARLY) + i * 1000).toISOString(), 1),
    );
    const recipients: Row[] = campaignsLocal.flatMap((c, i) => [
      { id: `${c.id}-enviado`, campaign_id: c.id, status: "sent", sent_at: TODAY_EARLY, contact_id: `ct-${i}-e`, contacts: contact(`ct-${i}-e`) },
      { id: `${c.id}-pendente`, campaign_id: c.id, status: "pending", sent_at: null, contact_id: `ct-${i}-p`, contacts: contact(`ct-${i}-p`) },
    ]);
    const { admin, consultas: queries } = fakeAdmin({ campaigns: campaignsLocal, campaign_recipients: recipients });

    const r = await rodarUmaRodadaDeCampanha(admin, NOW);

    expect(queries.campaigns).toBe(PAGINAS_POR_RODADA);
    expect(r.detalhe.match(/ritmo:teto_diario/g)).toHaveLength(CAMPANHAS_POR_PAGINA * PAGINAS_POR_RODADA);
    expect(r.detalhe).toContain("varredura:orcamento");
  });
});

describe("scan resumes where it stopped on the next tick (#4495)", () => {

  const TOTAL = CAMPANHAS_POR_PAGINA * PAGINAS_POR_RODADA + 5;
  const INDEX_OF_301 = CAMPANHAS_POR_PAGINA * PAGINAS_POR_RODADA;

  function scenarioLong() {
    const campaignsLocal = Array.from({ length: TOTAL }, (_, i) =>
      campaign(
        `e${String(i).padStart(3, "0")}`,
        new Date(Date.parse(TODAY_EARLY) + i * 1000).toISOString(),
        1,
        `canal-${i}`,
      ),
    );
    const recipients: Row[] = campaignsLocal.flatMap((c, i) => [
      {
        id: `${c.id}-enviado`,
        campaign_id: c.id,
        status: "sent",
        sent_at: TODAY_EARLY,
        contact_id: `ct-${i}-e`,
        contacts: contact(`ct-${i}-e`),
      },
      {
        id: `${c.id}-pendente`,
        campaign_id: c.id,
        status: "pending",
        sent_at: null,
        contact_id: `ct-${i}-p`,
        contacts: contact(`ct-${i}-p`, i === INDEX_OF_301),
      },
    ]);
    const tables: Record<string, Row[]> = { campaigns: campaignsLocal, campaign_recipients: recipients };
    return { campaigns: campaignsLocal, tabelas: tables };
  }


  const evaluated = (detail: string) => new Set([...detail.matchAll(/e(\d{3}):/g)].map((m) => m[1]!));

  it("⭐ the 301st is evaluated next tick and the stored cursor marks the stopping point", async () => {
    const { tabelas: tables } = scenarioLong();
    const { admin, consultas: queries } = fakeAdmin(tables);

    const firstLocal = await rodarUmaRodadaDeCampanha(admin, NOW);
    expect(firstLocal.detalhe.match(/ritmo:teto_diario/g)).toHaveLength(TOTAL - 5);
    expect(firstLocal.detalhe).toContain("varredura:orcamento");

    expect(queries.campaigns).toBe(PAGINAS_POR_RODADA);

    expect(tables.watchdog_cursors?.[0]).toMatchObject({
      consumer: "campanha:rodada",
      last_event_id: "e299",
    });

    const secondLocal = await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + 60_000));

    expect(secondLocal.detalhe).toContain("e300:pulado:opt_out");
    expect(secondLocal.pulados).toBe(1);

    expect(secondLocal.detalhe).not.toContain("e000:");


    expect(tables.watchdog_cursors?.[0]).toMatchObject({
      last_created_at: "1970-01-01T00:00:00.000Z",
      last_event_id: "00000000-0000-0000-0000-000000000000",
    });

    const third = await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + 120_000));
    expect(third.detalhe).toContain("e000:");
  });

  it("⭐ consecutive rounds use different batches and the third returns to the beginning", async () => {
    const { tabelas: tables } = scenarioLong();
    const { admin } = fakeAdmin(tables);

    const firstLocal = evaluated((await rodarUmaRodadaDeCampanha(admin, NOW)).detalhe);
    const secondLocal = evaluated((await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + 60_000))).detalhe);

    expect(firstLocal.size).toBe(CAMPANHAS_POR_PAGINA * PAGINAS_POR_RODADA);
    expect(secondLocal.size).toBeGreaterThan(0);

    expect([...secondLocal].filter((id) => firstLocal.has(id))).toEqual([]);

    const third = evaluated((await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + 120_000))).detalhe);
    expect(third.has("000")).toBe(true);
    expect(third.size).toBe(CAMPANHAS_POR_PAGINA * PAGINAS_POR_RODADA);
  });

  it("⭐ no active campaigns: round ends with `nada_a_fazer` and resets the cursor", async () => {
    const { campaigns, tabelas: tables } = scenarioLong();
    const { admin } = fakeAdmin(tables);


    await rodarUmaRodadaDeCampanha(admin, NOW);
    for (const c of campaigns) c.status = "paused";

    const r = await rodarUmaRodadaDeCampanha(admin, new Date(NOW.getTime() + 60_000));
    expect(r.detalhe).toBe("nada_a_fazer");
    expect(tables.watchdog_cursors?.[0]).toMatchObject({ last_event_id: "00000000-0000-0000-0000-000000000000" });
  });
});
