import { rotuloDoPasso, type EtapaDoMapa } from "@/lib/leads/agent-mapping";

/** As regras da edição das etapas do funil, sem tocar no banco. */

/** O que a tela sabe de cada etapa ao editá-la. Inclui as arquivadas — quem filtra é este módulo. */
export interface EtapaEditavel extends EtapaDoMapa {
  /**
   * Probabilidade de ganho, 0–100 (migration 0426), opcional porque as regras
   * de nome/papel/ordem deste arquivo nunca a leem — quem lê é a previsão.
   */
  win_probability?: number | null;
  /**
   * Janela de "esfriando" em horas (`crm_stages.expected_duration_hours`), a
   * coluna que o radar lê (`resolveStageWindow`).
   */
  expected_duration_hours?: number | null;
  slug: string;
  position: number;
  is_archived: boolean;
}

export type Resultado = { ok: true } | { ok: false; erro: string };

/** A recusa do arquivamento, com o único caso que a TELA precisa distinguir. */
export type ResultadoDeArquivamento =
  | { ok: true }
  | { ok: false; erro: string; precisaDestino?: true };

/** Só as etapas que disputam nome, marcação e slug — os índices parciais ignoram arquivadas. */
function ativas(etapas: EtapaEditavel[]): EtapaEditavel[] {
  return etapas.filter((e) => !e.is_archived);
}

/** Minúsculas, sem acento e sem espaço sobrando — o que o usuário lê como "o mesmo nome". */
export function chaveDeNome(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Recusa o nome que o usuário leria como duplicado. */
export function validarNomeDeEtapa(
  nome: string,
  etapas: EtapaEditavel[],
  etapaId: string | null,
): Resultado {
  if (!nome.trim()) {
    return { ok: false, erro: "Give the stage a name — it's what appears at the top of the column." };
  }

  const chave = chaveDeNome(nome);
  // Arquivadas não entram: recusar por causa de uma etapa que sumiu do quadro
  // seria um erro sem saída — o usuário não consegue nem ver o que colidiu.
  const colisao = ativas(etapas).find((e) => e.id !== etapaId && chaveDeNome(e.name) === chave);
  if (colisao) {
    return {
      ok: false,
      erro: `A stage named «${colisao.name}» already exists in this pipeline. Choose another name.`,
    };
  }

  return { ok: true };
}

/** A janela de "esfriando" aceita, em horas: de uma hora a um ano. */
export const JANELA_MIN_H = 1;
export const JANELA_MAX_H = 8760;

/** Recusa a janela de esfriamento que o radar não saberia interpretar. */
export function validarJanelaDeEsfriamento(horas: number): Resultado {
  if (!Number.isInteger(horas) || horas < JANELA_MIN_H || horas > JANELA_MAX_H) {
    return {
      ok: false,
      erro: `The cooling window goes from ${JANELA_MIN_H} to ${JANELA_MAX_H} hours (one hour to one year).`,
    };
  }
  return { ok: true };
}

// `crm_stages_slug_format`: ^[a-z0-9_-]{2,40}$. Um caractere já viola.
const SLUG_MIN = 2;
const SLUG_MAX = 40;

/** Slug técnico a partir do nome, só na criação da etapa. */
export function slugDeNome(
  nome: string,
  slugsExistentes: string[] = [],
  raizPadrao = "etapa",
): string {
  const base = nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, "");

  // Nome só de emoji, ou de uma letra só, não vira slug válido — e slug vazio
  // violaria o formato e o índice único de uma vez.
  const raiz = base.length >= SLUG_MIN ? base : raizPadrao;

  const ocupados = new Set(slugsExistentes);
  if (!ocupados.has(raiz)) return raiz;

  for (let n = 2; ; n++) {
    const sufixo = `-${n}`;
    const candidato = raiz.slice(0, SLUG_MAX - sufixo.length) + sufixo;
    if (!ocupados.has(candidato)) return candidato;
  }
}

/** Só ganho e perda são marcação; o resto do funil é ordem e nome. */
export interface Marcacao {
  is_won?: boolean;
  is_lost?: boolean;
}

const CAMPO_DO_PASSO = { won: "is_won", lost: "is_lost" } as const;
type PassoDeDesfecho = keyof typeof CAMPO_DO_PASSO;

/** Recusa a marcação que o banco recusaria, em português e citando a etapa. */
export function validarMarcacao(
  etapas: EtapaEditavel[],
  etapaId: string,
  marcacao: Marcacao,
): Resultado {
  const etapa = etapas.find((e) => e.id === etapaId);
  if (!etapa) {
    return { ok: false, erro: "That stage isn't part of this pipeline. Reload the page and try again." };
  }

  const desejado: Record<PassoDeDesfecho, boolean> = {
    won: marcacao.is_won ?? etapa.is_won,
    lost: marcacao.is_lost ?? etapa.is_lost,
  };

  if (desejado.won && desejado.lost) {
    return {
      ok: false,
      erro: `The stage «${etapa.name}» can't be both won and lost at the same time — choose one.`,
    };
  }

  for (const passo of ["won", "lost"] as const) {
    const campo = CAMPO_DO_PASSO[passo];
    const desfecho = passo;

    if (!desejado[passo] && etapa[campo]) {
      return {
        ok: false,
        erro:
          `The stage «${etapa.name}» is this pipeline's ${desfecho} stage and the pipeline needs one. Mark ANOTHER stage as ${desfecho} — the mark moves, it isn't deleted.`,
      };
    }

    if (desejado[passo] && etapa.agent_stage_hint && etapa.agent_stage_hint !== passo) {
      return {
        ok: false,
        erro:
          `The stage «${etapa.name}» represents «${rotuloDoPasso(etapa.agent_stage_hint)}» in the assistant's conversation, so it can't be the ${desfecho} stage. Change the assistant's mapping first.`,
      };
    }
  }

  return { ok: true };
}

export interface PatchDeMarcacao {
  is_won?: boolean;
  is_lost?: boolean;
  agent_stage_hint?: string | null;
}

export interface UpdateDeMarcacao {
  stageId: string;
  patch: PatchDeMarcacao;
}

/** A marcação desejada traduzida nos UPDATEs, NA ORDEM EM QUE PRECISAM SAIR. */
export function updatesDeMarcacao(
  etapas: EtapaEditavel[],
  etapaId: string,
  marcacao: Marcacao,
): UpdateDeMarcacao[] {
  const alvo = etapas.find((e) => e.id === etapaId);
  if (!alvo) return [];

  const liberacoes: UpdateDeMarcacao[] = [];
  const patchDoAlvo: PatchDeMarcacao = {};

  for (const passo of ["won", "lost"] as const) {
    const campo = CAMPO_DO_PASSO[passo];
    const desejado = marcacao[campo];
    if (desejado === undefined || desejado === alvo[campo]) continue;

    patchDoAlvo[campo] = desejado;

    if (!desejado) {
      if (alvo.agent_stage_hint === passo) patchDoAlvo.agent_stage_hint = null;
      continue;
    }

    // Arquivada não disputa: os índices únicos de ganho/perda são parciais.
    const anterior = ativas(etapas).find((e) => e.id !== alvo.id && e[campo]);
    if (!anterior) continue;

    const patch: PatchDeMarcacao = { [campo]: false };
    if (anterior.agent_stage_hint === passo) {
      patch.agent_stage_hint = null;
      patchDoAlvo.agent_stage_hint = passo;
    }
    liberacoes.push({ stageId: anterior.id, patch });
  }

  if (Object.keys(patchDoAlvo).length === 0) return liberacoes;
  return [...liberacoes, { stageId: alvo.id, patch: patchDoAlvo }];
}

/** Posição de uma etapa entre duas vizinhas (`null` = ponta da lista). */
export { midpoint as posicaoEntre } from "@/lib/kanban/fractional-indexing";

export interface PedidoDeArquivamento {
  /** Quantos negócios estão na etapa AGORA. */
  negocios: number;
  /** Para onde eles vão. `null` só é aceito com a etapa vazia. */
  destinoId: string | null;
}

/** Recusa o arquivamento que deixaria negócio órfão ou funil sem coluna. */
export function validarArquivamento(
  etapas: EtapaEditavel[],
  etapaId: string,
  { negocios, destinoId }: PedidoDeArquivamento,
): ResultadoDeArquivamento {
  const etapa = etapas.find((e) => e.id === etapaId);
  if (!etapa) {
    return { ok: false, erro: "That stage isn't part of this pipeline. Reload the page and try again." };
  }

  const restantes = ativas(etapas).filter((e) => e.id !== etapaId);
  if (restantes.length === 0) {
    return {
      ok: false,
      erro:
        `«${etapa.name}» is this pipeline's only stage. A pipeline with no stages disappears from the board and doesn't receive new deals — create another stage before archiving this one.`,
    };
  }

  for (const passo of ["won", "lost"] as const) {
    if (etapa[CAMPO_DO_PASSO[passo]]) {
      const desfecho = passo;
      return {
        ok: false,
        erro:
          `«${etapa.name}» is this pipeline's ${desfecho} stage. Mark ANOTHER stage as ${desfecho} before archiving this one — otherwise deals would keep ending up in a column off the board.`,
      };
    }
  }

  if (destinoId === etapaId) {
    return {
      ok: false,
      erro: `The deals in «${etapa.name}» need to go to another stage, not to itself.`,
    };
  }

  if (negocios > 0) {
    if (!destinoId) {
      return {
        ok: false,
        erro:
          `The stage «${etapa.name}» has ${negocios} ${negocios === 1 ? "negócio" : "negócios"}. Choose which stage they go to before archiving it.`,
        // A ÚNICA recusa que a tela troca por uma pergunta em vez de mostrar.
        precisaDestino: true,
      };
    }
    const destino = restantes.find((e) => e.id === destinoId);
    if (!destino) {
      return {
        ok: false,
        erro: `The stage chosen to receive the deals from «${etapa.name}» is no longer in the pipeline. Reload the page.`,
      };
    }

    // ⚠️ O DESTINO NÃO PODE SER A ETAPA DE GANHO NEM A DE PERDA, e os dois lados
    // são ruins de um jeito diferente.
    for (const passo of ["won", "lost"] as const) {
      if (destino[CAMPO_DO_PASSO[passo]]) {
        const desfecho = passo === "won" ? "de ganho" : "lost stage";
        return {
          ok: false,
          erro:
            `«${destino.name}» is this pipeline's ${desfecho} stage: sending the deals from «${etapa.name}» there would close them. Choose an open stage.`,
        };
      }
    }
  }

  return { ok: true };
}
