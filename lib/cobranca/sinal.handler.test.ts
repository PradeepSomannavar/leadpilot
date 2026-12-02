import { beforeEach, describe, expect, it, vi } from "vitest";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { bancoFalso, type BancoFalso } from "@/tests/helpers/banco-falso-da-cobranca";

const h = vi.hoisted(() => ({ sincronizar: vi.fn(), linha: null as { relida_em: string | null } | null, banco: undefined as unknown as BancoFalso }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => h.banco.cliente }));
vi.mock("./sincronizar", () => ({ sincronizar: h.sincronizar }));

import { cobrancaSinalHandler, JANELA_DO_COALESCER_MS } from "./sinal.handler";

const ORG = "dddddddd-0000-4000-8000-000000000001";
const row = (): EventRow => ({
  id: "ev-1", organization_id: ORG, event_type: "cobranca.sinal", entity_kind: "organization", entity_id: ORG,
  payload: { provedor: "stripe", evento_id: "evt_1" }, metadata: {}, consumed_by: [], attempts: 0,
});

beforeEach(() => {
  vi.clearAllMocks();
  h.banco = bancoFalso(() => ({ data: h.linha }));
  h.sincronizar.mockResolvedValue({ tipo: "aplicada", estado: "ativa", mudou: true, acao: "reativar" });
});

describe("Billing signal handler", () => {
  it("Runs for a suspended company so paid customers can regain access", () => {
    expect(cobrancaSinalHandler.naOrgParada).toBe("roda");
    expect(cobrancaSinalHandler.events).toEqual(["cobranca.sinal"]);
    expect(JANELA_DO_COALESCER_MS).toBe(30_000);
  });

  it("⭐ A read applied 10 s ago retries later without rereading", async () => {
    const reread = new Date(Date.now() - 10_000);
    h.linha = { relida_em: reread.toISOString() };
    const r = await cobrancaSinalHandler.handle(row());
    expect(r).toMatchObject({ consumer_key: "cobranca.sinal", status: "retry", retry_at: new Date(reread.getTime() + 30_000).toISOString() });
    expect(h.sincronizar).not.toHaveBeenCalled();
  });

  it("An old read is refreshed", async () => {
    h.linha = { relida_em: new Date(Date.now() - 60_000).toISOString() };
    expect(await cobrancaSinalHandler.handle(row())).toMatchObject({ status: "ok", detail: "aplicada" });
    expect(h.sincronizar).toHaveBeenCalledWith(h.banco.cliente, ORG);
  });

  it("An exempt company is skipped", async () => {
    h.linha = null;
    expect(await cobrancaSinalHandler.handle(row())).toMatchObject({ status: "skipped", detail: "org_isenta" });
  });

  it("Provider instability returns error so drain backoff eventually warns event_dead at the limit", async () => {
    h.linha = { relida_em: null };
    h.sincronizar.mockResolvedValue({ tipo: "falhou", erro: "provedor_fora", transitorio: true });
    expect(await cobrancaSinalHandler.handle(row())).toMatchObject({ status: "error", detail: "reading the provider failed: provedor_fora" });
  });

  it.each(["credencial_invalida", "leitura_invalida"] as const)(
    "⭐ %s cannot recover through retry: skips without event_dead in the COMPANY center because the owner has the problem",
    async (error) => {
      h.linha = { relida_em: null };
      h.sincronizar.mockResolvedValue({ tipo: "falhou", erro: error, transitorio: false });
      expect(await cobrancaSinalHandler.handle(row())).toMatchObject({ status: "skipped", detail: `leitura_nao_transitoria:${error}` });
    },
  );
});
