import { once } from "node:events";
import { describe, expect, it } from "vitest";

import { iniciarFilhoDoPacote } from "../e2e/helpers/filho-do-pacote-lgpd";

describe("manual package runner: own child only, joined before cleanup", () => {
  it("the deadline closes even a stopped child and only returns after closing their streams", async () => {
    const child = iniciarFilhoDoPacote(
      ["-e", 'process.stdout.write("PARADO\\n"); process.kill(process.pid, "SIGSTOP");'],
      1500,
    );
    const failure = expect(child.resultado).rejects.toThrow("excedeu o prazo");
    try {
      if (!child.processo.stdout) throw new Error("O filho não abriu stdout.");
      const [output] = await once(child.processo.stdout, "data");
      expect(String(output)).toBe("PARADO\n");
      await failure;
    } finally {
      await child.encerrar();
    }
    expect(child.processo.signalCode).toBe("SIGKILL");
    expect(child.processo.stdout?.closed).toBe(true);
    const pid = child.processo.pid;
    if (pid === undefined) throw new Error("O filho não recebeu PID.");
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  });

  it("cleaning also closes and joins an active child before its deadline", async () => {
    const child = iniciarFilhoDoPacote(
      ["-e", 'process.stdout.write("ATIVO\\n"); setInterval(() => {}, 1000);'],
      30_000,
    );
    const failure = expect(child.resultado).rejects.toThrow("filho do pacote");
    try {
      if (!child.processo.stdout) throw new Error("O filho não abriu stdout.");
      await once(child.processo.stdout, "data");
    } finally {
      await child.encerrar();
    }
    await failure;
    expect(child.processo.signalCode).toBe("SIGKILL");
    const pid = child.processo.pid;
    if (pid === undefined) throw new Error("O filho não recebeu PID.");
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  });
});
