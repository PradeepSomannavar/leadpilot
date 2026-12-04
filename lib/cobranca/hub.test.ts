import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ler: vi.fn(), logError: vi.fn() }));
vi.mock("@/lib/cobranca/painel", () => ({ lerPainelDaAssinatura: h.ler }));
vi.mock("@/lib/logger", () => ({ logger: { error: h.logError } }));

import { lerPainelDoHub, oQueOHubMostra } from "./hub";

describe("What the suspended-account hub shows", () => {
  it.each([
    [{ administra: true, tipo: "cobranca", cobrancaLigada: true, temAssinatura: true }, "pagamento"],
    [{ administra: false, tipo: "cobranca", cobrancaLigada: true, temAssinatura: true }, "avise_o_admin"],
    [{ administra: true, tipo: "administrativa", cobrancaLigada: true, temAssinatura: true }, "contato"],
    [{ administra: true, tipo: "cobranca", cobrancaLigada: false, temAssinatura: true }, "contato"],
    [{ administra: true, tipo: "cobranca", cobrancaLigada: true, temAssinatura: false }, "contato"],
    [{ administra: false, tipo: "administrativa", cobrancaLigada: false, temAssinatura: false }, "avise_o_admin"],
  ] as const)("%j → %s", (entry, expected) => {
    expect(oQueOHubMostra(entry)).toBe(expected);
  });
});

describe("lerPainelDoHub — panel read failure does not crash the hub", () => {
  const admin = {} as SupabaseClient;

  it("⭐ A throwing read returns null so the hub falls back to contact without a pay button and logs the error", async () => {
    h.ler.mockRejectedValue(new Error("cobranca: uso ilegível"));
    const panel = await lerPainelDoHub(admin, "org-1");
    expect(panel).toBeNull();
    expect(h.logError).toHaveBeenCalledTimes(1);
    expect(oQueOHubMostra({ administra: true, tipo: "cobranca", cobrancaLigada: true, temAssinatura: panel?.assinatura != null })).toBe("contato");
  });

  it("A successful read returns the panel", async () => {
    h.ler.mockResolvedValue({ assinatura: null });
    expect(await lerPainelDoHub(admin, "org-1")).toEqual({ assinatura: null });
  });
});
