import { beforeEach, describe, expect, it, vi } from "vitest";

const control = vi.hoisted(() => ({
  falharHandlers: false,


  sincronizar: vi.fn(async (...argsLocal: unknown[]) => {}),
}));

vi.mock("@/lib/event-log/aviso-do-laco", () => ({
  sincronizarAvisoDoLacoDeEventLog: (...args: unknown[]) => control.sincronizar(...args),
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
  _reiniciarProntidaoDoLaco,
  carregarDepsDoLaco,
  prontidaoDoLacoDeEventLog,
} from "@/lib/event-log/drain-loop";

function logger() {
  const info = vi.fn();
  const warn = vi.fn();
  const error = vi.fn();
  return {
    log: { info, warn, error } as unknown as Parameters<typeof carregarDepsDoLaco>[0],
    info,
    warn,
    error,
  };
}

describe("event_log fast loop boot", () => {
  beforeEach(() => {
    control.falharHandlers = false;
    control.sincronizar.mockClear();
    _reiniciarProntidaoDoLaco();
  });

  it("failure in register-handlers appears in Central without blaming the admin client", async () => {
    control.falharHandlers = true;
    const l = logger();

    const deps = await carregarDepsDoLaco(l.log);

    expect(deps).toBeNull();
    expect(prontidaoDoLacoDeEventLog()).toMatchObject({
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

    const deps = await carregarDepsDoLaco(l.log);

    expect(deps).not.toBeNull();
    expect(prontidaoDoLacoDeEventLog()).toEqual({ carregado: true, motivo: null });
    expect(control.sincronizar).toHaveBeenCalledWith(expect.anything(), "saudavel", l.log);
  });

  it("the readiness comes BEFORE the round-trip to the Central, not after", async () => {
    const l = logger();
    let prontidaoDuringSync: unknown = null;
    control.sincronizar.mockImplementationOnce(async () => {
      prontidaoDuringSync = prontidaoDoLacoDeEventLog();
    });

    await carregarDepsDoLaco(l.log);

    expect(prontidaoDuringSync).toEqual({ carregado: true, motivo: null });
  });
});
