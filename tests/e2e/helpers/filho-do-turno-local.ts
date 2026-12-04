import { execFile } from "node:child_process";

const LIMIT_OF_STDERR = 2000;

export function diagnosticoDoFilho(
  error: { code?: unknown; signal?: unknown; killed?: unknown },
  stderr: string,
): string {
  const redacted = stderr
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s@]+@/gi, "<url-com-senha>@")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<jwt>")
    .replace(/\b(sk|tok|rk|pk)[-_][\w-]{8,}/gi, "<chave>")
    .trim();
  const cauda = redacted.length > LIMIT_OF_STDERR ? `…${redacted.slice(-LIMIT_OF_STDERR)}` : redacted;
  const saida = `código=${String(error.code ?? "?")} sinal=${String(error.signal ?? "nenhum")} morto_pelo_prazo=${error.killed === true}`;
  return `${saida} stderr=${cauda || "(vazio)"}`;
}

export function iniciarFilhoDoTurno(
  args: string[],
  deadlineMs: number,
  environment: { E2E_TURNO_DB_URL?: string } = {},
) {
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0)
    throw new Error("A preparação do turno exige um prazo positivo.");
  let close!: () => void;
  const closed = new Promise<void>((resolves) => {
    close = resolves;
  });
  let resolvesLocal!: () => void;
  let rejectLocal!: (error: Error) => void;
  const result = new Promise<void>((resolves, reject) => {
    resolvesLocal = resolves;
    rejectLocal = reject;
  });
  const processLocal = execFile(
    process.execPath,
    args,
    {
      env: { ...process.env, ...environment },
      timeout: deadlineMs,
      killSignal: "SIGKILL",
      maxBuffer: 1024 * 1024,
    },
    (error, stdout, stderr) => {
      if (error) rejectLocal(new Error(`O filho do turno falhou ou excedeu o prazo. ${diagnosticoDoFilho(error, String(stderr))}`));
      else resolvesLocal();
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
