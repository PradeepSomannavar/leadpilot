import { failureSupersededByRuntime, type RuntimeIdentity } from "@/lib/system/runtime-identity";

/** Vocabulário e transições de uma atualização disparada pela UI. */

export type RunStatus = "dispatched" | "success" | "failed" | "failed_rolled_back";
export type RunStep = "backup" | "codigo" | "banco";

/**
 * Depois disso sem notícia, a UI trata o run como desfecho desconhecido.
 * 15 min é folgado:
 */
export const RUN_STALE_AFTER_MS = 15 * 60 * 1000;

const TERMINAL: readonly RunStatus[] = ["success", "failed", "failed_rolled_back"];

/** Só existe uma transição legítima: de `dispatched` para um desfecho. */
export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return from === "dispatched" && TERMINAL.includes(to);
}

/**
 * `unknown` é DERIVADO na leitura, nunca gravado: um agente morto não consegue
 * anunciar a própria morte.
 */
export function isRunStale(dispatchedAt: string, now: Date): boolean {
  const started = Date.parse(dispatchedAt);
  if (Number.isNaN(started)) return true;
  return now.getTime() - started > RUN_STALE_AFTER_MS;
}

/**
 * O rollback deste run já foi superado por uma troca de app que não passou por
 * aqui?
 */
export function rollbackFoiSuperado(
  versionUpdatedAt: string | null | undefined,
  runFinishedAt: string | null | undefined,
  versaoReportadaPeloHost?: string | null | undefined,
  run?: { from_version?: string | null; to_version?: string | null } | null,
): boolean {
  if (!versionUpdatedAt || !runFinishedAt) return false;
  const gravado = Date.parse(versionUpdatedAt);
  const terminou = Date.parse(runFinishedAt);
  if (Number.isNaN(gravado) || Number.isNaN(terminou)) return false;
  if (gravado <= terminou) return false;

  // Sem saber o que o host reportou, fica valendo o run: é o degrau
  // conservador, e é o comportamento de antes desta função existir.
  if (!versaoReportadaPeloHost) return false;
  const descritasPeloRun = [run?.to_version, run?.from_version].filter(Boolean);
  return !descritasPeloRun.includes(versaoReportadaPeloHost);
}

/** O run terminou BEM e o host ainda não teve chance de contar? */
export function sucessoJaInstalado(
  versionUpdatedAt: string | null | undefined,
  runFinishedAt: string | null | undefined,
  run?: { status?: string | null; to_version?: string | null } | null,
  now?: Date,
): boolean {
  if (run?.status !== "success" || !run.to_version) return false;
  if (!runFinishedAt) return false;
  const terminou = Date.parse(runFinishedAt);
  if (Number.isNaN(terminou)) return false;
  const agora = now ?? new Date();
  if (agora.getTime() - terminou > RUN_STALE_AFTER_MS) return false;
  if (!versionUpdatedAt) return true;
  const gravado = Date.parse(versionUpdatedAt);
  if (Number.isNaN(gravado)) return true;
  // Empate conta como "o host ainda não falou": a escrita do `run_result` e a
  // do heartbeat são de relógios diferentes, e na janela de um segundo o degrau …
  return gravado <= terminou;
}

/**
 * O que aconteceu com o banco na rodada de atualização — o pedaço que até
 * agora só existia no log do servidor.
 */
export type RodadaDoBanco = {
  /** Houve disputa de lock com o sistema no ar em alguma passada. */
  disputa: boolean;
  /** Quantas retentativas a rodada gastou depois da primeira passada. */
  retentativas: number;
  /** Em qual passada a rodada fechou (1 = primeira). */
  passada: number;
};

/**
 * Lê a rodada de banco da linha de `system_update_runs`. Devolve `null` quando
 * ela não foi medida por inteiro — coluna nula é "não medido", e nulo é o que …
 */
export function rodadaDoBancoDaLinha(
  linha:
    | {
        disputa_de_banco?: boolean | null;
        retentativas_do_banco?: number | null;
        passada_do_banco?: number | null;
      }
    | null
    | undefined,
): RodadaDoBanco | null {
  if (!linha) return null;
  if (typeof linha.disputa_de_banco !== "boolean") return null;
  if (typeof linha.retentativas_do_banco !== "number") return null;
  if (typeof linha.passada_do_banco !== "number") return null;
  return {
    disputa: linha.disputa_de_banco,
    retentativas: linha.retentativas_do_banco,
    passada: linha.passada_do_banco,
  };
}

function passadasPorExtenso(passada: number): string {
  return passada === 2 ? "two passes" : `${passada} passes`;
}

function retentativasPorExtenso(retentativas: number): string {
  return retentativas === 1 ? "one retry" : `${retentativas} retries`;
}

/**
 * Conta o que aconteceu com o banco quando a atualização terminou — em
 * português de gente, para a tela de atualização mostrar.
 */
export function textoDaRodadaDoBanco(rodada: RodadaDoBanco | null | undefined): string | null {
  if (!rodada) return null;

  const { disputa, retentativas, passada } = rodada;
  if (typeof disputa !== "boolean") return null;
  if (!Number.isInteger(retentativas) || retentativas < 0) return null;
  if (!Number.isInteger(passada) || passada < 1) return null;
  // Uma passada por tentativa: sem isto, { retentativas: 5, passada: 2 } viraria
  // uma frase que contradiz a si mesma.
  if (passada < retentativas + 1) return null;

  if (retentativas === 0) {
    return disputa
      ? "There was contention with the system using the database, but the first pass closed."
      : "The database updated in one go, on the first pass, without contention with the live system.";
  }

  if (disputa) {
    return `The database was in contention with the live system: it took ${passadasPorExtenso(
      passada,
    )} and ${retentativasPorExtenso(retentativas)} until the database update closed.`;
  }

  // `retentativas >= 1` com `disputa: false` é um estado que NINGUÉM produz:
  return null;
}

/** `v1.33.0` e `1.33.0` são a mesma versão — a versão da imagem não leva o `v`. */
function semPrefixoV(versao: string): string {
  return versao.trim().replace(/^v/i, "");
}

/**
 * O nome aponta para uma VERSÃO PUBLICADA — `1.33.0` e `v1.33.0` valem; uma
 * marca de desenvolvimento (SHA, `dev-...`) não.
 */
export function ehVersaoPublicada(versao: string | null | undefined): boolean {
  return /^\d+\.\d+\.\d+$/.test(semPrefixoV(versao ?? ""));
}

/** APP_VERSION corroborates a later host observation; it never replaces it. */
export function rollbackDesmentidoPeloApp(
  run:
    | {
        status?: string | null;
        to_version?: string | null;
        from_version?: string | null;
        finished_at?: string | null;
      }
    | null
    | undefined,
  versaoEmExecucao: string | null | undefined,
  confirmation?: RuntimeIdentity,
): boolean {
  if (!confirmation || !failureSupersededByRuntime(confirmation, run)) return false;
  return Boolean(versaoEmExecucao) && confirmation.base_version === semPrefixoV(versaoEmExecucao!);
}
