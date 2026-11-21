import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";

/** As regras do mapeamento passo-do-agente → etapa-do-tenant, sem tocar no banco. */

/** O que a tela sabe de cada etapa. Arquivadas não chegam aqui — quem monta a lista filtra. */
export interface EtapaDoMapa {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;
  agent_stage_hint: string | null;
}

/** Passo → id da etapa escolhida (`null` = de propósito sem etapa). */
export type EntradaDeMapeamento = Record<string, string | null | undefined>;

export type ResultadoValidacao = { ok: true } | { ok: false; erros: string[] };

/** Como cada passo do agente se chama para quem não conhece o produto por dentro. */
export const ROTULO_DO_PASSO: Readonly<Record<LeadStage, string>> = {
  new: "New lead",
  contacted: "First contact",
  qualifying: "Qualifying",
  qualified: "Qualified",
  negotiating: "In negotiation",
  won: "Won",
  lost: "Lost",
};

/** O mesmo passo, explicado para quem nunca configurou um CRM. */
export const EXPLICACAO_DO_PASSO: Readonly<Record<LeadStage, string>> = {
  new: "just reached out and no one has responded yet",
  contacted: "already responded to",
  qualifying: "it's figuring out what the person needs",
  qualified: "it's already clear what to offer",
  negotiating: "is settling on price, time, or terms",
  won: "closed the deal",
  lost: "didn't close",
};

function ehPasso(valor: string): valor is LeadStage {
  return (LEAD_STAGES as readonly string[]).includes(valor);
}

/** A explicação do passo. Hint fora do vocabulário não inventa frase. */
export function explicacaoDoPasso(passo: string): string | null {
  return ehPasso(passo) ? EXPLICACAO_DO_PASSO[passo] : null;
}

/** Rótulo de tela. Hint fora do vocabulário (banco antigo) sai cru, mas nunca em branco. */
export function rotuloDoPasso(passo: string): string {
  return ehPasso(passo) ? ROTULO_DO_PASSO[passo] : passo;
}

/** Passos que a entrada declara ter mexido — chave ausente ≠ chave com `null`. */
function passosMencionados(entrada: EntradaDeMapeamento): Set<string> {
  return new Set(
    Object.entries(entrada)
      .filter(([, stageId]) => stageId !== undefined)
      .map(([passo]) => passo),
  );
}

/** Recusa o que o banco recusaria — antes de tocar o banco, e em português. */
export function validarMapeamento(
  entrada: EntradaDeMapeamento,
  etapas: EtapaDoMapa[],
): ResultadoValidacao {
  const erros: string[] = [];
  const etapaJaUsadaPor = new Map<string, LeadStage>();
  const mencionados = passosMencionados(entrada);

  for (const [passo, stageId] of Object.entries(entrada)) {
    const errosAntes = erros.length;
    // Chave ausente e chave com `undefined` são a mesma coisa: passo não mexido.
    if (stageId === undefined) continue;

    if (!ehPasso(passo)) {
      erros.push(`«${passo}» isn't a step in the assistant's conversation.`);
      continue;
    }
    const rotulo = ROTULO_DO_PASSO[passo];

    // `null` é escolha do tenant, não omissão — nada a validar.
    if (stageId === null) continue;

    const etapa = etapas.find((e) => e.id === stageId);
    if (!etapa) {
      erros.push(
        `The stage chosen for «${rotulo}» isn't part of this pipeline. Reload the page and choose again.`,
      );
      continue;
    }

    // O índice único `uniq_crm_stages_pipeline_hint`: uma etapa, um passo.
    const donoAnterior = etapaJaUsadaPor.get(etapa.id);
    if (donoAnterior) {
      erros.push(
        `The stage «${etapa.name}» already represents «${ROTULO_DO_PASSO[donoAnterior]}» and can't represent «${rotulo}» too. Each stage counts for one step only.`,
      );
      continue;
    }
    etapaJaUsadaPor.set(etapa.id, passo);

    // Coerência com is_won/is_lost, nos DOIS sentidos (CHECK da 0084).
    if (passo === "won" && !etapa.is_won) {
      erros.push(
        `The stage «${etapa.name}» isn't this pipeline's closing (won) stage, so it can't represent «${rotulo}».`,
      );
    } else if (passo === "lost" && !etapa.is_lost) {
      erros.push(
        `The stage «${etapa.name}» isn't this pipeline's loss stage, so it can't represent «${rotulo}».`,
      );
    } else if (etapa.is_won && passo !== "won") {
      erros.push(
        `The stage «${etapa.name}» is this pipeline's won stage, so it can only represent «${ROTULO_DO_PASSO.won}».`,
      );
    } else if (etapa.is_lost && passo !== "lost") {
      erros.push(
        `The stage «${etapa.name}» is this pipeline's loss stage, so it can only represent «${ROTULO_DO_PASSO.lost}».`,
      );
    }

    // ⚠️ ETAPA OCUPADA POR UM PASSO QUE A ENTRADA NÃO MENCIONA.
    const hintAtual = etapa.agent_stage_hint;
    if (erros.length === errosAntes && hintAtual && hintAtual !== passo && !mencionados.has(hintAtual)) {
      erros.push(
        `The stage «${etapa.name}» already represents «${rotuloDoPasso(hintAtual)}». Free it up before using it for «${rotulo}».`,
      );
    }
  }

  return erros.length === 0 ? { ok: true } : { ok: false, erros };
}

export interface UpdateDeEtapa {
  stageId: string;
  hint: LeadStage | null;
}

/** O mapa desejado traduzido nos UPDATEs mínimos. */
export function diffParaUpdates(
  atual: EtapaDoMapa[],
  desejado: EntradaDeMapeamento,
): UpdateDeEtapa[] {
  const passosEmJogo = passosMencionados(desejado);

  const limpar: UpdateDeEtapa[] = [];
  const ocupar: UpdateDeEtapa[] = [];

  for (const etapa of atual) {
    const alvoDaEtapa = Object.entries(desejado).find(
      ([, stageId]) => stageId === etapa.id,
    )?.[0];

    // `!== undefined` e não veracidade: `find` devolve ausência como undefined,
    // e o contrato deste arquivo é "chame depois de validar" — não é papel do …
    if (alvoDaEtapa !== undefined) {
      if (etapa.agent_stage_hint !== alvoDaEtapa && ehPasso(alvoDaEtapa)) {
        // A etapa alvo LARGA o passo que declarava — e esse unset precisa sair
        // na primeira leva também.
        if (etapa.agent_stage_hint) limpar.push({ stageId: etapa.id, hint: null });
        ocupar.push({ stageId: etapa.id, hint: alvoDaEtapa });
      }
      continue;
    }

    // A etapa perdeu o passo que declarava — mas só se esse passo estava em jogo.
    if (etapa.agent_stage_hint && passosEmJogo.has(etapa.agent_stage_hint)) {
      limpar.push({ stageId: etapa.id, hint: null });
    }
  }

  return [...limpar, ...ocupar];
}

// COBERTURA — a lacuna precisa ser VISÍVEL onde ela custa (spec 17 passo 4)

/** Os passos que MOVEM o card, e por isso precisam de destino. */
export const PASSOS_QUE_PRECISAM_DE_ETAPA = [
  "new",
  "contacted",
  "qualifying",
  "qualified",
  "negotiating",
] as const;

export interface CoberturaDoFunil {
  /** Quantos passos têm uma etapa apontada. */
  traduzidos: number;
  /** Quantos passos MOVEM o card e por isso precisam de destino. */
  total: number;
  /** Nenhum passo traduzido: o agente cuida do funil e não sabe para onde ir. */
  mudo: boolean;
  /** Os passos sem destino, em português, para a tela poder nomeá-los. */
  faltando: string[];
}

/** Quanto deste funil o agente sabe percorrer. */
export function coberturaDoFunil(etapas: readonly EtapaDoMapa[]): CoberturaDoFunil {
  const apontados = new Set(
    etapas
      .filter((e) => e.agent_stage_hint !== null && e.agent_stage_hint !== "")
      .map((e) => e.agent_stage_hint as string),
  );
  const faltando = PASSOS_QUE_PRECISAM_DE_ETAPA.filter((p) => !apontados.has(p));
  const traduzidos = PASSOS_QUE_PRECISAM_DE_ETAPA.length - faltando.length;
  return {
    traduzidos,
    total: PASSOS_QUE_PRECISAM_DE_ETAPA.length,
    // MUDO é diferente de incompleto: um funil com 3 de 5 passos o agente
    // percorre em parte; com 0 ele não consegue mover nada, nunca.
    mudo: traduzidos === 0,
    faltando: faltando.map((p) => rotuloDoPasso(p)),
  };
}
