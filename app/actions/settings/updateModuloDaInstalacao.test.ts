import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  upsert: vi.fn(),
  audit: vi.fn(),
  rpc: vi.fn(),
  escrita: vi.fn(),
  revalidar: vi.fn(),
}));

// The action uses escritaDeAdminOuRecusa (rule D), which calls this helper.
vi.mock("@/lib/auth/requirePlatformAdmin", () => ({ requirePlatformAdminEscrita: () => deps.escrita() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/cache", () => ({ revalidatePath: deps.revalidar }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ in: async () => ({ data: [], error: null }) }),
      upsert: deps.upsert,
    }),
    rpc: deps.rpc,
  }),
}));

import { EscritaDePlatformAdminNegada } from "@/lib/auth/recusa-de-escrita-de-admin";
import { updateModuloDaInstalacao } from "./updateModuloDaInstalacao";

const actions = () => deps.audit.mock.calls.map((c) => (c[0] as { action: string }).action);

beforeEach(() => {
  vi.clearAllMocks();
  deps.upsert.mockResolvedValue({ error: null });
  // The first release frees 3; the second (after saving) finds none.
  // `mockReset`: `clearAllMocks` does not empty the `mockResolvedValueOnce` queue.
  deps.rpc.mockReset().mockResolvedValueOnce({ data: 3, error: null }).mockResolvedValue({ data: 0, error: null });
  deps.escrita.mockResolvedValue({ user: { id: "eu" } });
});

describe("updateModuloDaInstalacao", () => {
  it("with the screens available, service playbooks can be ENABLED", async () => {
    expect(await updateModuloDaInstalacao({ modulo: "fluxos_atendimento", ligado: true })).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ chave: "MODULO_FLUXOS_DE_ATENDIMENTO", valor: "ligado" }),
      expect.anything(),
    );
  });

  it("disabling playbooks remains allowed and does not call billing release", async () => {
    expect(await updateModuloDaInstalacao({ modulo: "fluxos_atendimento", ligado: false })).toEqual({ ok: true });
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("the external database can be enabled as before", async () => {
    expect(await updateModuloDaInstalacao({ modulo: "banco_externo", ligado: true })).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledTimes(1);
  });

  it("⭐ enabling a module revalidates the CRM MENU, not just the admin screen", async () => {
    await updateModuloDaInstalacao({ modulo: "banco_externo", ligado: true });
    const calls = deps.revalidar.mock.calls;
    expect(calls).toEqual(expect.arrayContaining([["/admin/sistema"]]));
    expect(calls).toEqual(expect.arrayContaining([["/app", "layout"]]));
  });

  it("DISABLING also revalidates the menu — the entry point must disappear immediately", async () => {
    await updateModuloDaInstalacao({ modulo: "banco_externo", ligado: false });
    expect(deps.revalidar.mock.calls).toEqual(expect.arrayContaining([["/app", "layout"]]));
  });

  it.each(["forbidden_scope", "mfa_required"] as const)(
    "write rejection (%s) RETURNS as a result — does not throw to the error boundary — and nothing is saved or released",
    async (codigo) => {
      deps.escrita.mockRejectedValue(new EscritaDePlatformAdminNegada(codigo));
      expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: false })).toEqual({ ok: false, error: codigo });
      expect(deps.upsert).not.toHaveBeenCalled();
      expect(deps.rpc).not.toHaveBeenCalled();
      expect(deps.audit).not.toHaveBeenCalled();
    },
  );
});

describe("the billing setting", () => {
  it("enabling saves the setting and releases nothing (release only happens when disabling)", async () => {
    expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: true })).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ chave: "MODULO_COBRANCA", valor: "ligado" }),
      expect.anything(),
    );
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("disabling releases suspended organizations BEFORE saving the setting and audits the count", async () => {
    expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: false })).toEqual({ ok: true });
    expect(deps.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ chave: "MODULO_COBRANCA", valor: "desligado" }),
      expect.anything(),
    );
    expect(deps.rpc).toHaveBeenCalledWith("fn_cobranca_liberar_suspensoes", { p_ator: "eu" });
    expect(deps.rpc.mock.invocationCallOrder[0]).toBeLessThan(deps.upsert.mock.invocationCallOrder[0]!);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "cobranca.modulo_desligado", actorUserId: "eu", metadata: { liberadas: 3 } }),
    );
    expect(actions()).toEqual(["platform.modulo_updated", "cobranca.modulo_desligado"]);
  });

  it("⭐ disabling releases again AFTER saving the setting and audits the total", async () => {
    deps.rpc.mockReset().mockResolvedValueOnce({ data: 3, error: null }).mockResolvedValueOnce({ data: 1, error: null });
    expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: false })).toEqual({ ok: true });
    expect(deps.rpc).toHaveBeenCalledTimes(2);
    expect(deps.rpc.mock.invocationCallOrder[1]).toBeGreaterThan(deps.upsert.mock.invocationCallOrder[0]!);
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "cobranca.modulo_desligado", metadata: { liberadas: 4 } }),
    );
  });

  it("failure of the second release does not undo disabling: the setting was already saved", async () => {
    deps.rpc
      .mockReset()
      .mockResolvedValueOnce({ data: 3, error: null })
      .mockResolvedValueOnce({ data: null, error: { code: "57014", message: "timeout" } });
    expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: false })).toEqual({ ok: true });
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "cobranca.modulo_desligado", metadata: { liberadas: 3 } }),
    );
  });

  it("⭐ a failed release leaves the setting INTACT: no write, no audit, and the row stays on screen for retry", async () => {
    deps.rpc.mockReset().mockResolvedValue({ data: null, error: { code: "42501", message: "negado" } });
    expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: false })).toEqual({
      ok: false,
      error: "liberacao_falhou",
    });
    expect(deps.upsert).not.toHaveBeenCalled();
    expect(actions()).toEqual([]);
  });

  it("a setting write failure after release returns write_failed and disabling is not audited", async () => {
    deps.upsert.mockResolvedValue({ error: { code: "57014", message: "timeout" } });
    expect(await updateModuloDaInstalacao({ modulo: "cobranca", ligado: false })).toEqual({
      ok: false,
      error: "write_failed",
    });
    expect(deps.rpc).toHaveBeenCalledTimes(1);
    expect(actions()).toEqual([]);
  });
});
