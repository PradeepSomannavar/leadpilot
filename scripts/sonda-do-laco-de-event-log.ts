



import {
  carregarDepsDoLaco,
  MARCA_LACO_CARREGADO,
  prontidaoDoLacoDeEventLog,
} from "@/lib/event-log/drain-loop";

const rows: string[] = [];

// Logger falso: a sonda não quer o log formatado, quer saber SE a marca saiu —
// e sai pelo mesmo `log.info` do boot, então a marca é observada de verdade.
const sonda = {
  info: (msg: string) => rows.push("info " + msg),
  warn: (msg: string) => rows.push("warn " + msg),
  error: (msg: string) => rows.push("error " + msg),
  debug: () => {},
  child: () => sonda,
} as unknown as Parameters<typeof carregarDepsDoLaco>[0];

function verdict(ok: boolean, data: Record<string, unknown>): void {
  process.stdout.write(
    JSON.stringify({ ok, marca: MARCA_LACO_CARREGADO, ...data }) + "\n",
  );
  process.exit(ok ? 0 : 1);
}

async function main(): Promise<void> {
  const deps = await carregarDepsDoLaco(sonda);
  const readiness = prontidaoDoLacoDeEventLog();
  const reason = readiness.motivo ?? "sem motivo registrado";

  if (!deps) verdict(false, { etapa: "carregarDepsDoLaco", carregado: false, motivo: reason, linhas: rows });
  if (!rows.some((l) => l.includes(MARCA_LACO_CARREGADO))) {
    verdict(false, { etapa: "marca-ausente-no-log", carregado: readiness.carregado, motivo: reason, linhas: rows });
  }
  if (!readiness.carregado) verdict(false, { etapa: "prontidao", carregado: false, motivo: reason, linhas: rows });

  verdict(true, { etapa: "ok", carregado: true, motivo: null, linhas: rows });
}

main().catch((err: unknown) => {
  verdict(false, {
    etapa: "excecao-na-sonda",
    motivo: err instanceof Error ? err.message : String(err),
    linhas: rows,
  });
});
