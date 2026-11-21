/**
 * Sonda do gate de publicação (issue #604): prova, DENTRO da imagem do worker,
 * que o laço do `event_log` CARREGA — não só que o contêiner sobe.
 */
import {
  carregarDepsDoLaco,
  MARCA_LACO_CARREGADO,
  prontidaoDoLacoDeEventLog,
} from "@/lib/event-log/drain-loop";

const linhas: string[] = [];

// Logger falso: a sonda não quer o log formatado, quer saber SE a marca saiu —
// e sai pelo mesmo `log.info` do boot, então a marca é observada de verdade.
const sonda = {
  info: (msg: string) => linhas.push("info " + msg),
  warn: (msg: string) => linhas.push("warn " + msg),
  error: (msg: string) => linhas.push("error " + msg),
  debug: () => {},
  child: () => sonda,
} as unknown as Parameters<typeof carregarDepsDoLaco>[0];

function veredito(ok: boolean, dados: Record<string, unknown>): void {
  process.stdout.write(
    JSON.stringify({ ok, marca: MARCA_LACO_CARREGADO, ...dados }) + "\n",
  );
  process.exit(ok ? 0 : 1);
}

async function main(): Promise<void> {
  const deps = await carregarDepsDoLaco(sonda);
  const prontidao = prontidaoDoLacoDeEventLog();
  const motivo = prontidao.motivo ?? "sem motivo registrado";

  if (!deps) veredito(false, { etapa: "carregarDepsDoLaco", carregado: false, motivo, linhas });
  if (!linhas.some((l) => l.includes(MARCA_LACO_CARREGADO))) {
    veredito(false, { etapa: "marca-ausente-no-log", carregado: prontidao.carregado, motivo, linhas });
  }
  if (!prontidao.carregado) veredito(false, { etapa: "prontidao", carregado: false, motivo, linhas });

  veredito(true, { etapa: "ok", carregado: true, motivo: null, linhas });
}

main().catch((err: unknown) => {
  veredito(false, {
    etapa: "excecao-na-sonda",
    motivo: err instanceof Error ? err.message : String(err),
    linhas,
  });
});
