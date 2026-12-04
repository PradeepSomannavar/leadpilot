import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { GET } from "@/app/api/v1/ai/turn-traces/route";
import { janelaDaLeitura } from "@/lib/retencao/janela-do-traco";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { AI_TELEMETRY_RETENTION_DAYS: "100" } }));

const NOW = new Date("2026-10-26T12:34:56.789Z");
const CUT = new Date(NOW.getTime() - 100 * 86_400_000);
const ORG = "b3201000-0000-4000-8000-000000000001";

function database() {
  const calls: Array<[string, ...unknown[]]> = [];
  const query: Record<string, unknown> = {};
  for (const metodo of ["select", "eq", "gte", "lte", "lt", "order", "limit"]) {
    query[metodo] = (...args: unknown[]) => {
      calls.push([metodo, ...args]);
      return query;
    };
  }
  query.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({ data: [], error: null }).then(resolve);
  return {
    chamadas: calls,
    client: {
      from: (t: string) => {
        calls.push(["from", t]);
        return query;
      },
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ORG, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  } as never);
});
afterEach(() => vi.useRealTimers());

const ask = (query: string) =>
  GET(new NextRequest(`http://localhost/api/v1/ai/turn-traces?${query}`));

describe("the reader validates calendar and order before consulting", () => {
  it.each([
    "desde=2026-99-99",
    "desde=2026-02-30",
    "ate=2026-02-29",
    "ate=2026-04-31",
    "desde=2026-10-20&ate=2026-10-19",
    "desde=2026-10-27",
  ])("%s returns 422 canonical", async (query) => {
    const db = database();
    vi.mocked(createClient).mockResolvedValue(db.client as never);
    const answer = await ask(query);
    expect(answer.status).toBe(422);
    expect(await answer.json()).toMatchObject({ error: { code: "invalid_query" } });
    expect(createClient).not.toHaveBeenCalled();
    expect(db.chamadas).toEqual([]);
  });

  it("accepts February 29th in leap year without normalizing to March", async () => {
    const answer = await ask("desde=2024-02-29&ate=2024-02-29");
    expect(answer.status).toBe(200);
    expect((await answer.json()).data.motivo_do_vazio).toBe("fora_da_retencao");
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("the temporal boundary is not reopened by the final filter", () => {
  it("the cut uses the time of pruning, including in the middle of the day", () => {
    const window = janelaDaLeitura({ desde: "2026-01-01" }, 100, NOW);
    expect(window.de.toISOString()).toBe(CUT.toISOString());
    expect(window.truncada).toBe(true);
  });

  it("a fully expired order is left empty, without searching for expired backlog", async () => {
    const answer = await ask("desde=2020-01-01&ate=2020-01-02");
    expect(answer.status).toBe(200);
    expect((await answer.json()).data).toMatchObject({
      tracos: [],
      total: 0,
      motivo_do_vazio: "fora_da_retencao",
      corte_retencao_em: CUT.toISOString(),
      truncado_pela_retencao: true,
      janela: { dias: 0 },
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("queries the inclusive start and exclusive end of the UTC day", async () => {
    const db = database();
    vi.mocked(createClient).mockResolvedValue(db.client as never);
    const answer = await ask("desde=2026-10-25&ate=2026-10-25");
    expect(answer.status).toBe(200);
    expect(db.chamadas).toContainEqual(["gte", "created_at", "2026-10-25T00:00:00.000Z"]);
    expect(db.chamadas).toContainEqual(["lt", "created_at", "2026-10-26T00:00:00.000Z"]);
    expect(db.chamadas).toContainEqual(["eq", "organization_id", ORG]);
    expect((await answer.json()).data.motivo_do_vazio).toBe("nenhum_turno_na_janela");
  });
});
