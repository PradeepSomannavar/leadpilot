import { createClient as criarSupabase } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import type { ContagemDaCampanha } from "@/lib/campanhas/metricas";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const CAMPAIGN = "33333333-3333-4333-8333-333333333333";
const OTHER_ORG = "44444444-4444-4444-8444-444444444444";
const OTHER_CAMPAIGN = "55555555-5555-4555-8555-555555555555";
const CARIMBO = "2026-10-20T12:00:00.000Z";

function recipient(i: number) {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    organization_id: ORG,
    campaign_id: CAMPAIGN,
    status: "pending",
    eligibility_status: "eligible",
    sent_at: null as string | null,
    delivered_at: null as string | null,
    read_at: null as string | null,
    replied_at: null as string | null,
    opted_out_at: null as string | null,
  };
}
type Row = ReturnType<typeof recipient>;
const list = (n: number) => Array.from({ length: n }, (_, i) => recipient(i + 1));

function bancada(
  rows: Row[],
  options: {
    maxRows?: number;
    erroNaPagina?: number;
    campanhaExiste?: boolean;
    antesDaPagina?: (numero: number, rows: Row[]) => void;
  } = {},
) {
  const queries: URL[] = [];
  const readIds: string[] = [];
  let page = 0;
  const transport: typeof fetch = async (input) => {
    const url = new URL(String(input));
    queries.push(url);
    const table = url.pathname.split("/").at(-1);
    let data: Array<Record<string, unknown>>;
    if (table === "campaign_recipients") {
      page++;
      options.antesDaPagina?.(page, rows);
      if (page === options.erroNaPagina) {
        return Response.json({ message: "falha na página", code: "XX000" }, { status: 500 });
      }
      data = rows;
    } else {
      expect(table).toBe("campaigns");
      data = options.campanhaExiste === false ? [] : [{ id: CAMPAIGN, organization_id: ORG }];
    }
    for (const [column, filter] of url.searchParams) {
      if (filter.startsWith("eq.")) data = data.filter((l) => l[column] === filter.slice(3));
      if (filter.startsWith("gt."))
        data = data.filter((l) => String(l[column]) > filter.slice(3));
    }
    const order = url.searchParams.get("order");
    if (order) {
      expect(order).toBe("id.asc");
      data = [...data].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    }
    const start = Number(url.searchParams.get("offset") ?? 0);
    const limit = Math.min(
      Number(url.searchParams.get("limit") ?? Infinity),
      options.maxRows ?? 1000,
    );
    const received = data.slice(start, start + limit);
    if (table === "campaign_recipients") readIds.push(...received.map((l) => String(l.id)));
    const columns = url.searchParams
      .get("select")!
      .split(",")
      .map((c) => c.trim());
    // Without Content-Range/count: its absence must not mean zero/end.
    return Response.json(received.map((l) => Object.fromEntries(columns.map((c) => [c, l[c]]))));
  };
  const client = criarSupabase("http://postgrest.invalid", "chave-sintetica", {
    global: { fetch: transport },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  vi.mocked(createClient).mockResolvedValue(client as never);
  return { consultas: queries, idsLidos: readIds };
}

async function call() {
  return GET(new NextRequest(`http://localhost/api/v1/campaigns/${CAMPAIGN}/metrics`), {
    params: Promise.resolve({ id: CAMPAIGN }),
  });
}

async function metrics() {
  const res = await call();
  expect(res.status).toBe(200);
  expect(res.headers.get("x-request-id")).toBeTruthy();
  return (await res.json()).data as {
    contagem: ContagemDaCampanha;
    parcial: boolean;
    progresso: number;
    taxas: Record<string, number | null>;
  };
}

describe("campaign metrics above max_rows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "11111111-1111-4111-8111-111111111111", idioma: "en" } as AuthUser,
      org: { orgId: ORG, name: "Org", role: "manager" },
    } as never);
  });

  it.each([1000, 137])("counts 1,485 rows with max_rows=%i, without count", async (maxRows) => {
    const rows = list(1485);
    rows.forEach((l, i) => {
      if (i < 225) Object.assign(l, { status: "sent", sent_at: CARIMBO });
      else if (i < 262) l.status = "failed";
    });
    const { consultas: queries, idsLidos: readIds } = bancada(rows.reverse(), { maxRows });
    const m = await metrics();
    expect(m.contagem).toMatchObject({
      total: 1485,
      elegiveis: 1485,
      enviados: 225,
      falharam: 37,
      pendentes: 1223,
    });
    expect(m.parcial).toBe(false);
    expect(readIds).toEqual(list(1485).map((l) => l.id));
    expect(queries).toHaveLength(Math.ceil(1485 / maxRows) + 1);
  });

  it.each([19_999, 20_000, 20_001])("20,000-row cap with %i rows", async (n) => {
    const { consultas: queries, idsLidos: readIds } = bancada(list(n));
    const m = await metrics();
    expect(m.contagem.total).toBe(Math.min(n, 20_000));
    expect(m.contagem.pendentes).toBe(Math.min(n, 20_000));
    expect(m.parcial).toBe(n > 20_000);
    expect(new Set(readIds).size).toBe(readIds.length);
    expect(queries).toHaveLength(21);
    if (n >= 20_000) expect(queries.at(-1)!.searchParams.get("limit")).toBe("1");
  });

  it("limits the last page and probe even with max_rows below 1,000", async () => {
    const { consultas: queries } = bancada(list(20_001), { maxRows: 137 });
    const m = await metrics();
    expect(m.contagem.total).toBe(20_000);
    expect(m.parcial).toBe(true);
    expect(queries.at(-2)!.searchParams.get("limit")).toBe("135");
    expect(queries.at(-1)!.searchParams.get("limit")).toBe("1");
  });

  it("keeps the guard and does not query data when denied", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden", "Acesso negado.", 403),
    });
    expect((await call()).status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
    expect(requireRole).toHaveBeenCalledWith("manager", {
      requestId: expect.any(String),
      resource: "campaigns",
    });
  });

  it("filters organization and campaign on every page and in the probe", async () => {
    const rows = list(20_001);
    rows.push({ ...recipient(30_001), organization_id: OTHER_ORG });
    rows.push({ ...recipient(30_002), campaign_id: OTHER_CAMPAIGN });
    const { consultas: queries } = bancada(rows);
    expect((await metrics()).contagem.total).toBe(20_000);
    for (const url of queries) {
      expect(url.searchParams.get("organization_id")).toBe(`eq.${ORG}`);
      expect(url.searchParams.get("campaign_id")).toBe(`eq.${CAMPAIGN}`);
      expect(url.searchParams.get("order")).toBe("id.asc");
    }
  });

  it("does not count recipients from another organization or campaign", async () => {
    bancada(
      [
        recipient(1),
        { ...recipient(2), organization_id: OTHER_ORG, status: "failed" },
        { ...recipient(3), campaign_id: OTHER_CAMPAIGN, sent_at: CARIMBO },
      ],
      { maxRows: 1 },
    );
    expect((await metrics()).contagem).toMatchObject({
      total: 1,
      pendentes: 1,
      enviados: 0,
      falharam: 0,
    });
  });

  it.each([2, 21])(
    "page/probe failure %i returns an error without publishing incomplete counts",
    async (pageError) => {
      bancada(list(20_001), { erroNaPagina: pageError });
      const res = await call();
      expect(res.status).toBe(500);
      expect(await res.json()).toMatchObject({
        error: { code: "internal_error", message: "falha na página" },
      });
    },
  );

  it.each([true, false])(
    "empty campaign exists=%s preserves tenant-scoped query and 404",
    async (campaignExists) => {
      const { consultas: queries } = bancada([], { campanhaExiste: campaignExists });
      const res = await call();
      expect(res.status).toBe(campaignExists ? 200 : 404);
      const query = queries.at(-1)!;
      expect(query.pathname).toContain("/campaigns");
      expect(query.searchParams.get("organization_id")).toBe(`eq.${ORG}`);
      expect(query.searchParams.get("id")).toBe(`eq.${CAMPAIGN}`);
      if (campaignExists)
        expect((await res.json()).data).toMatchObject({
          contagem: { total: 0 },
          parcial: false,
          progresso: 0,
        });
      else expect((await res.json()).error.code).toBe("campanha_nao_encontrada");
    },
  );

  it("continues counting cumulative timestamps and statuses across pages", async () => {
    const rows = list(8);
    rows[0]!.status = "queued";
    rows[1]!.status = "sending";
    Object.assign(rows[2]!, {
      status: "replied",
      sent_at: CARIMBO,
      delivered_at: CARIMBO,
      read_at: CARIMBO,
      replied_at: CARIMBO,
    });
    Object.assign(rows[3]!, { status: "excluded", eligibility_status: "excluded" });
    rows[4]!.status = "failed";
    rows[5]!.status = "cancelled";
    rows[6]!.opted_out_at = CARIMBO;
    bancada(rows, { maxRows: 2 });
    const m = await metrics();
    expect(m.contagem).toEqual({
      total: 8,
      elegiveis: 7,
      excluidos: 1,
      pendentes: 2,
      naFila: 1,
      enviando: 1,
      enviados: 1,
      entregues: 1,
      lidos: 1,
      responderam: 1,
      falharam: 1,
      cancelados: 1,
      optOut: 1,
    });
    expect(m.taxas).toEqual({ entrega: 1, leitura: 1, resposta: 1, falha: 0.5, optOut: 1 });
    expect(m.progresso).toBe(2 / 7);
  });

  it("deletion before the cursor neither shifts nor skips the next recipient", async () => {
    const { idsLidos: readIds } = bancada(list(5), {
      maxRows: 2,
      antesDaPagina: (n, rows) => {
        if (n === 2) rows.shift();
      },
    });
    expect((await metrics()).contagem.total).toBe(5);
    expect(readIds).toEqual(list(5).map((l) => l.id));
    // Leitura viva: inclui a linha observada antes da exclusão; não é snapshot.
  });

  it("insertion after the cursor is observed without relying on the initial total", async () => {
    const { idsLidos: readIds } = bancada(list(4), {
      maxRows: 2,
      antesDaPagina: (n, rows) => {
        if (n === 2) rows.push(recipient(5));
      },
    });
    expect((await metrics()).contagem.total).toBe(5);
    expect(readIds).toEqual(list(5).map((l) => l.id));
  });
});
