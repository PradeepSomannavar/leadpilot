import { execFile, type ChildProcess } from "node:child_process";

const active = new Map<ChildProcess, Promise<void>>();

export async function encerrarFilhosDaProvaDeEmail(): Promise<void> {
  const current = [...active];
  for (const [child] of current) child.kill("SIGKILL");
  await Promise.all(current.map(([, closed]) => closed));
}

export async function executarFilhoDaProvaDeEmail(
  args: string[],
  input: Record<string, unknown>,
  deadlineMs = 20_000,
): Promise<{ result: Record<string, unknown>; pid: number; closed_before_cleanup: true }> {
  return new Promise((resolves, reject) => {
    let closed!: () => void;
    const end = new Promise<void>((resolvesClosed) => {
      closed = resolvesClosed;
    });
    const child = execFile(
      process.execPath,
      args,
      {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: deadlineMs,
        killSignal: "SIGKILL",
        maxBuffer: 128 * 1_024,
      },
      (error, stdout) => {
        active.delete(child);
        closed();
        if (error) {
          const failure = new Error(
            "O filho próprio da prova de e-mail falhou e já foi encerrado.",
          );
          Object.assign(failure, { pid: child.pid, closed_before_cleanup: true });
          reject(failure);
          return;
        }
        try {
          if (!child.pid) throw new Error();
          const line = stdout.trim().split("\n").at(-1) ?? "";
          const result = JSON.parse(line) as Record<string, unknown>;
          if (result === null || typeof result !== "object" || Array.isArray(result))
            throw new Error();
          resolves({ result, pid: child.pid, closed_before_cleanup: true });
        } catch {
          reject(new Error("O filho encerrado não devolveu um recibo JSON válido."));
        }
      },
    );
    active.set(child, end);
    child.stdin?.on("error", () => {

    });
    child.stdin?.end(JSON.stringify(input));
  });
}
