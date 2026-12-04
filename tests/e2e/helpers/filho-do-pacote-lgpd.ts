import { execFile } from "node:child_process";

export function iniciarFilhoDoPacote(args: string[], deadlineMs: number) {
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0)
    throw new Error("O filho do pacote exige um prazo positivo.");
  let close!: () => void;
  const closed = new Promise<void>((resolves) => {
    close = resolves;
  });
  let resolvesLocal!: (stdout: string) => void;
  let rejectLocal!: (error: Error) => void;
  const result = new Promise<string>((resolves, reject) => {
    resolvesLocal = resolves;
    rejectLocal = reject;
  });
  const processLocal = execFile(
    process.execPath,
    args,
    {
      env: { ...process.env },
      timeout: deadlineMs,
      killSignal: "SIGKILL",
      maxBuffer: 1024 * 1024,
      encoding: "utf8",
    },
    (error, stdout) => {
      if (error) rejectLocal(new Error("O filho do pacote falhou ou excedeu o prazo."));
      else resolvesLocal(stdout);
    },
  );
  processLocal.once("close", close);
  const closeLocal = async () => {
    if (processLocal.pid !== undefined && processLocal.exitCode === null && processLocal.signalCode === null)
      processLocal.kill("SIGKILL");
    await closed;
  };
  return { processo: processLocal, resultado: result, encerrar: closeLocal };
}
