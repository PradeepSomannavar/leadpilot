import { beforeEach, describe, expect, it, vi } from "vitest";

const control = vi.hoisted(() => ({
  falharHandlers: false,


  sincronizar: vi.fn(async (...argsLocal: unknown[]) => {}),
}));

vi.mock("@/lib/event-log/aviso-do-laco", () => ({
  syncEventLogLoopNotice: (...args: unknown[]) => control.sincronizar(...args),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: vi.fn() }),
}));

vi.mock("@/lib/event-log/drain", () => ({
  drainEventLog: vi.fn(async () => ({ scanned: 0, done: 0, retried: 0, failed: 0, dead: 0 })),
}));

vi.mock("@/lib/event-log/register-handlers", () => ({
  ensureHandlersRegistered: () => {
    if (control.falharHandlers) throw new Error("register-handlers indisponível");
  },
}));

import {
  _resetLoopReadiness,
  loadLoopDeps,
  eventLogLoopReadiness,
} from "@/lib/event-log/drain-loop";

function logger() {
  const info = vi.fn();
  const warn = vi.fn();
  const error = vi.fn();
  return {
    log: { info, warn, error } as unknown as Parameters<typeof loadLoopDeps>[0],
    info,
    warn,
    error,
  };
}

describe("event_log fast loop boot", () => {
  beforeEach(() => {
    control.falharHandlers = false;
    control.sincronizar.mockClear();
    _resetLoopReadiness();
  });

  it("failure in register-handlers appears in Central without blaming the admin client", async () => {
    control.falharHandlers = true;
    const l = logger();

    const deps = await loadLoopDeps(l.log);

    expect(deps).toBeNull();
    expect(eventLogLoopReadiness()).toMatchObject({
      carregado: false,
      motivo: "register-handlers indisponível",
    });
    expect(control.sincronizar).toHaveBeenCalledWith(expect.anything(), "degradado", l.log);
    expect(l.error).toHaveBeenCalledWith(
      expect.stringContaining("falha ao carregar dependências do laço"),
      expect.objectContaining({ error: "register-handlers indisponível" }),
    );
    expect(l.error.mock.calls.flat().join("\n")).not.toContain("não consegui montar o admin client");
  });

  it("healthy boot resolves old warning and marks loop loaded", async () => {
    const l = logger();

    const deps = await loadLoopDeps(l.log);

    expect(deps).not.toBeNull();
    expect(eventLogLoopReadiness()).toEqual({ carregado: true, motivo: null });
    expect(control.sincronizar).toHaveBeenCalledWith(expect.anything(), "saudavel", l.log);
  });

  it("the readiness comes BEFORE the round-trip to the Central, not after", async () => {
    const l = logger();
    let prontidaoDuringSync: unknown = null;
    control.sincronizar.mockImplementationOnce(async () => {
      prontidaoDuringSync = eventLogLoopReadiness();
    });

    await loadLoopDeps(l.log);

    expect(prontidaoDuringSync).toEqual({ carregado: true, motivo: null });
  });
});
