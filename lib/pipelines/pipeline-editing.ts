import { chaveDeNome, slugDeNome } from "@/lib/leads/stage-editing";

/** As regras da edição dos FUNIS, sem tocar no banco. */

/** O que as regras precisam saber de cada funil. Inclui os arquivados — quem filtra é este módulo. */
export interface FunilEditavel {
  id: string;
  name: string;
  slug: string;
  position: number;
  is_default: boolean;
  /**
   * Onde nasce o lead de quem já é cliente (migration 0262). Opcional porque um
   * chamador que só troca nome ou posição não precisa carregá-la, e porque a …
   */
  is_client_pipeline?: boolean;
  is_archived: boolean;
  /** Opcional porque NENHUMA regra daqui a usa — ela só existe para a tela. */
  description?: string | null;
}

/** O que amarra o funil ao resto do sistema, contado ANTES de arquivar ou excluir. */
export interface DependenciasDoFunil {
  /** Negócios (`crm_leads`) apontando para o funil. */
  negocios: number;
  /** Nomes das fontes de webhook que têm este funil como destino padrão. */
  fontesDeWebhook: string[];
  /** Nomes das automações ATIVAS que mandam card para este funil. */
  regrasAtivas: string[];
}

export type Resultado = { ok: true } | { ok: false; erro: string };

/** Só os funis que disputam nome e aparecem na lista. */
function ativos(funis: FunilEditavel[]): FunilEditavel[] {
  return funis.filter((f) => !f.is_archived);
}

function lista(nomes: string[]): string {
  return nomes.map((n) => `«${n}»`).join(", ");
}

/** Slug técnico do funil, só na criação. */
export function slugDeFunil(nome: string, slugsExistentes: string[] = []): string {
  return slugDeNome(nome, slugsExistentes, "funil");
}

/** Recusa o nome que o usuário leria como duplicado. */
export function validarNomeDeFunil(
  nome: string,
  funis: FunilEditavel[],
  funilId: string | null,
): Resultado {
  if (!nome.trim()) {
    return { ok: false, erro: "Give the pipeline a name — it's what appears in the list and at the top of the board." };
  }

  const chave = chaveDeNome(nome);
  // Arquivados não entram: recusar por causa de um funil que sumiu da lista
  // seria um erro sem saída — o usuário não consegue nem ver o que colidiu.
  const colisao = ativos(funis).find((f) => f.id !== funilId && chaveDeNome(f.name) === chave);
  if (colisao) {
    return { ok: false, erro: `A pipeline named «${colisao.name}» already exists. Choose another name.` };
  }

  return { ok: true };
}

/** O funil ATIVO que já ocupa o nome de `funilId` (#2559) — `null` quando o nome está livre. */
export function nomeOcupadoPorAtivo(funis: FunilEditavel[], funilId: string): string | null {
  const funil = funis.find((f) => f.id === funilId);
  if (!funil) return null;
  const chave = chaveDeNome(funil.name);
  const colisao = ativos(funis).find((f) => f.id !== funilId && chaveDeNome(f.name) === chave);
  return colisao?.name ?? null;
}

/** Recusa o arquivamento que deixaria a operação sem quadro ou quebraria uma entrada de lead. */
export function validarArquivamento(
  funis: FunilEditavel[],
  funilId: string,
  deps: DependenciasDoFunil,
): Resultado {
  const funil = funis.find((f) => f.id === funilId);
  if (!funil) {
    return { ok: false, erro: "That pipeline is no longer in your list. Reload the page and try again." };
  }

  if (ativos(funis).filter((f) => f.id !== funilId).length === 0) {
    return {
      ok: false,
      erro:
        `«${funil.name}» is the only active pipeline. Without any pipeline there's no board to open and nowhere to send new deals — create another pipeline before archiving this one.`,
    };
  }

  if (funil.is_default) {
    return {
      ok: false,
      erro:
        `«${funil.name}» is the default pipeline: it's where a deal created without a chosen pipeline goes. Mark ANOTHER pipeline as default before archiving this one.`,
    };
  }

  // #2559 — A MARCA DE FUNIL DE CLIENTES NÃO VAI PRESA NO ARQUIVO.
  if (funil.is_client_pipeline && !funis.some((f) => f.id !== funilId && f.is_client_pipeline)) {
    return {
      ok: false,
      erro:
        "«{nome}» is the client pipeline: it's where the lead of someone who is already a client goes. Mark ANOTHER pipeline as the client pipeline before archiving this one.",
    };
  }

  if (deps.fontesDeWebhook.length > 0) {
    const plural = deps.fontesDeWebhook.length > 1;
    // ⚠️ A FRASE NÃO AFIRMA QUE A ENTRADA VAI PARAR, e a diferença não é
    // estilo:
    return {
      ok: false,
      erro:
        `«${funil.name}» is the destination ${plural ? "of the forms" : "of the form"} ${lista(deps.fontesDeWebhook)}. Point ${plural ? "the forms" : "the form"} to another pipeline before archiving this one — otherwise the lead arriving through ${plural ? "eles" : "ele"} has no board.`,
    };
  }

  if (deps.regrasAtivas.length > 0) {
    const plural = deps.regrasAtivas.length > 1;
    return {
      ok: false,
      erro:
        `${plural ? "The automations" : "The automation"} ${lista(deps.regrasAtivas)} ${plural ? "mandam" : "manda"} card to «${funil.name}». Adjust ${plural ? "those automations" : "that automation"} before archiving the pipeline.`,
    };
  }

  // Funil COM negócios arquiva: some da lista e do seletor, o histórico continua
  // apontando para ele. É exatamente o que arquivar existe para fazer.
  return { ok: true };
}

/** Recusa a exclusão definitiva — a operação que não tem volta. */
export function podeExcluirDeVez(
  funis: FunilEditavel[],
  funilId: string,
  deps: DependenciasDoFunil,
): Resultado {
  const antes = validarArquivamento(funis, funilId, deps);
  if (!antes.ok) return antes;

  if (deps.negocios > 0) {
    const funil = funis.find((f) => f.id === funilId)!;
    const n = deps.negocios;
    const um = n === 1;
    const negocio = um ? "negócio" : "negócios";
    const historico = um ? "dele" : "deles";
    /** ⚠️ O CONSELHO MUDA CONFORME DE ONDE O CLIQUE VEIO (#979). */
    const conselho = funil.is_archived
      ? `It's already archived, so archiving again doesn't solve it: unarchive it and resolve ${um ? "the deal" : "the deals"} before deleting.`
      : `Archive instead of deleting — the pipeline leaves the list and nothing is lost.`;

    return {
      ok: false,
      erro:
        `«${funil.name}» has ${n} ${negocio}, and the history ${historico} points to this pipeline. ${conselho}`,
    };
  }

  return { ok: true };
}

/** As marcas exclusivas que um funil pode carregar — uma por organização, cada uma. */
export type MarcaExclusiva = "is_default" | "is_client_pipeline";

export interface UpdateDePadrao {
  pipelineId: string;
  patch: Partial<Record<MarcaExclusiva, boolean>>;
}

/**
 * A troca de uma marca exclusiva de funil traduzida nos UPDATEs, NA ORDEM EM QUE
 * PRECISAM SAIR.
 */
export function updatesDeMarcaExclusiva(
  funis: FunilEditavel[],
  novoId: string,
  marca: MarcaExclusiva,
): UpdateDePadrao[] {
  const novo = funis.find((f) => f.id === novoId);
  if (!novo || novo[marca]) return [];

  const updates: UpdateDePadrao[] = [];
  const anterior = funis.find((f) => f.id !== novoId && f[marca]);
  if (anterior) updates.push({ pipelineId: anterior.id, patch: { [marca]: false } });

  updates.push({ pipelineId: novoId, patch: { [marca]: true } });
  return updates;
}

/** O nome que o resto do código já importa. Um caso de `updatesDeMarcaExclusiva`. */
export function updatesDePadrao(funis: FunilEditavel[], novoId: string): UpdateDePadrao[] {
  return updatesDeMarcaExclusiva(funis, novoId, "is_default");
}

/** Uma regra de automação como ela sai do banco — `actions` é jsonb cru. */
export interface RegraDeAutomacao {
  name: string;
  is_active: boolean;
  actions: unknown;
}

/** Nomes das automações ativas que citam este funil. */
export function regrasQueApontamPara(regras: RegraDeAutomacao[], pipelineId: string): string[] {
  const nomes: string[] = [];
  for (const regra of regras) {
    if (!regra.is_active || !Array.isArray(regra.actions)) continue;
    const cita = regra.actions.some((acao) => {
      const config = (acao as { config?: unknown } | null)?.config;
      if (!config || typeof config !== "object") return false;
      return (config as { pipeline_id?: unknown }).pipeline_id === pipelineId;
    });
    if (cita) nomes.push(regra.name);
  }
  return nomes;
}

/** As etapas com que um funil novo nasce. */
export const ETAPAS_INICIAIS: ReadonlyArray<{
  name: string;
  slug: string;
  is_won: boolean;
  is_lost: boolean;
}> = [
  { name: "New", slug: "novo", is_won: false, is_lost: false },
  { name: "In progress", slug: "em_andamento", is_won: false, is_lost: false },
  { name: "Won", slug: "ganho", is_won: true, is_lost: false },
  { name: "Lost", slug: "perdido", is_won: false, is_lost: true },
];

/** Posição de um funil entre dois vizinhos (`null` = ponta da lista). */
export { midpoint as posicaoEntre } from "@/lib/kanban/fractional-indexing";
