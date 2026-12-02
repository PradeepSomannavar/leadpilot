import { once } from "node:events";
import { describe, expect, it } from "vitest";

import { iniciarFilhoDoTurno } from "../e2e/helpers/filho-do-turno-local";

async function finishedUntil(promise: Promise<unknown>, deadline: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), deadline);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

describe("isolated shift of the test: deadline and joining before cleaning", () => {
  it("closes a stopped child for the term, with closed streams and missing PID", async () => {
    const child = iniciarFilhoDoTurno(
      ["-e", 'process.stdout.write("PARADO\\n"); process.kill(process.pid, "SIGSTOP");'],
      1500,
    );
    const closed = once(child.processo, "close");
    const result = child.resultado.then(
      () => "ok",
      () => "erro",
    );
    try {
      if (!child.processo.stdout) throw new Error("O filho não abriu stdout.");
      const [output] = await once(child.processo.stdout, "data");
      expect(String(output)).toBe("PARADO\n");
      expect(await finishedUntil(result, 3000)).toBe(true);
      expect(await result).toBe("erro");
      expect(child.processo.signalCode).toBe("SIGKILL");
      expect(child.processo.stdout.closed).toBe(true);
      const pid = child.processo.pid;
      if (pid === undefined) throw new Error("O filho não recebeu PID.");
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
    } finally {

      if (child.processo.exitCode === null && child.processo.signalCode === null)
        child.processo.kill("SIGKILL");
      await closed;
      await result;
    }
  });

  it("cleanup stops and joins the active child before its deadline", async () => {
    const child = iniciarFilhoDoTurno(
      ["-e", 'process.stdout.write("ATIVO\\n"); setInterval(() => {}, 1000);'],
      30_000,
    );
    const closed = once(child.processo, "close");
    const result = child.resultado.then(
      () => "ok",
      () => "erro",
    );
    try {
      if (!child.processo.stdout) throw new Error("O filho não abriu stdout.");
      await once(child.processo.stdout, "data");
      expect(await finishedUntil(child.encerrar(), 1000)).toBe(true);
      expect(child.processo.signalCode).toBe("SIGKILL");
      expect(child.processo.stdout.closed).toBe(true);
      const pid = child.processo.pid;
      if (pid === undefined) throw new Error("O filho não recebeu PID.");
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
      expect(await result).toBe("erro");
    } finally {
      if (child.processo.exitCode === null && child.processo.signalCode === null)
        child.processo.kill("SIGKILL");
      await closed;
      await result;
    }
  });

  it("child failure leads to error in the exit code and tail of stderr, without the credential", async () => {
    const child = iniciarFilhoDoTurno(
      [
        "-e",
        'process.stderr.write("conectando em postgres://postgres:senha-secreta@127.0.0.1:54322/postgres\\n"); ' +
          'process.stderr.write("A conversa não pertence à fixture de ofertas indicada.\\n"); process.exit(3);',
      ],
      10_000,
    );
    const error = await child.resultado.then(() => null, (e: unknown) => e as Error);
    await child.encerrar();
    expect(error?.message).toContain("código=3");
    expect(error?.message).toContain("morto_pelo_prazo=false");
    expect(error?.message).toContain("A conversa não pertence à fixture de ofertas indicada.");
    expect(error?.message).not.toContain("senha-secreta");
  });
});
