import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";

import { apresentacaoOferecidaNoTurno } from "./apresentacao-ligada";

vi.mock("@/lib/organizacao/capacidades", () => ({ capacidadesDaOrganizacao: vi.fn() }));

const ORG = "11000000-0000-4000-8000-000000000001";
const admin = {} as SupabaseClient;
const log = { warn: vi.fn() };
const query = vi.fn();
const offered = () => apresentacaoOferecidaNoTurno(admin, { query } as never, ORG, log);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(capacidadesDaOrganizacao).mockResolvedValue(["apresentacao_do_catalogo"]);
});

describe("apresentacaoOferecidaNoTurno", () => {
  it("capability disabled: not offered and table not queried", async () => {
    vi.mocked(capacidadesDaOrganizacao).mockResolvedValue([]);
    expect(await offered()).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });

  it("enabled without an active presentation: not offered", async () => {
    query.mockResolvedValue({ rows: [{ ativa: false }] });
    expect(await offered()).toBe(false);
    expect(query.mock.calls[0]![1]).toEqual([ORG]);
  });

  it("enabled with an active presentation: offered", async () => {
    query.mockResolvedValue({ rows: [{ ativa: true }] });
    expect(await offered()).toBe(true);
  });

  it("query failure does not crash the turn: not offered, warning emitted", async () => {
    query.mockRejectedValue(new Error("banco fora"));
    expect(await offered()).toBe(false);
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
