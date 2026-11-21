/**
 * Espelho do avanço de funil no kanban do CRM — LIGADO. O harness (lead_state) é
 * a fonte da verdade do funil do agente;
 */
import { sincronizaEstagioDoAgente } from '@/lib/leads/agent-stage-sync';
import { insertInboxItem, type InboxDedupe } from '../../db/repository';
import type { Queryable } from '../../queue/queue';
import type { CrmEdgeConfig } from './mcp-client';
import type { LeadStage } from '../../agent/lead-state';

export type MirrorReason =
  | 'not_configured'
  | 'human_conflict'
  /**
   * O negócio está num funil que este agente não cuida (spec 17 passo 3).
   *
   * ⚠️ FORA de MIRROR_WARN_ONLY, de propósito. É estado legítimo do produto —
   * mas no dia 1 de cada agente ele é 100% dos movimentos, e um veto silencioso
   * em massa se lê como "a IA parou de funcionar". O aviso é o que transforma
   * uma proteção num fato compreensível.
   */
  | 'fora_do_escopo'
  /**
   * A etapa de destino é de PERDA e o motivo da perda é do humano (issue #917).
   *
   * ⚠️ FORA de MIRROR_WARN_ONLY, e por uma razão diferente da de
   * `fora_do_escopo`: não é estado que se resolve sozinho com paciência — o
   * negócio que o agente quis fechar como perdido CONTINUA aberto, e o dono
   * precisa saber que a IA parou ali e por quê. Warn silencioso deixaria o card
   * parado num funil que parece só atrasado. O item de inbox é o ensinamento:
   * marque como perdido e informe o motivo (o banco recusa motivo que o agente invente).
   */
  | 'perda_sem_motivo'
  /**
   * A etapa de destino exige CAMPOS que o negócio não tem (issue #1536).
   *
   * ⚠️ FORA de MIRROR_WARN_ONLY, pelo MESMO motivo de `perda_sem_motivo`: não é
   * incidente (nada quebrou, a régua funcionou) e não é estado que se resolve
   * sozinho — o card parou num funil que pede dado, e o dono precisa saber QUAL
   * dado falta. O `detalhe` vem de `recusaDeCamposObrigatorios`, com os rótulos.
   */
  | 'campos_obrigatorios'
  | 'crm_error'
  | 'crm_unavailable';

export type MirrorResult =
  | { ok: true }
  | {
      ok: false;
      reason: MirrorReason;
      detail: string;
      /**
       * O NOME da etapa de destino no funil do DONO (issue #3148), quando o
       * resolvedor o conhece.
       */
      stageName?: string;
      /**
       * O NEGÓCIO (`crm_leads.id`) que o sync resolveu para o contato, quando
       * chegou a resolver.
       */
      negocioId?: string;
    };

/**
 * Os não-movimentos que são ESTADO LEGÍTIMO do produto: warn no log do run, sem
 * item de inbox.
 */
export const MIRROR_WARN_ONLY: ReadonlySet<MirrorReason> = new Set<MirrorReason>([
  'not_configured',
  'human_conflict',
]);

/** O aviso que vai para a Central quando o espelho recusa — `null` = warn-only. */
export interface AvisoDoEspelho {
  title: string;
  body: string;
  /** Como NÃO abrir outro igual enquanto o primeiro está aberto. */
  dedupe: InboxDedupe;
}

/** O dedupe dos dois avisos do espelho: (kind, ref, título). */
const DEDUPE_DO_ESPELHO: InboxDedupe = 'kind_ref_e_titulo';

/** COMO O AVISO NOMEIA A ETAPA DE DESTINO — o nome que está no funil do DONO. */
function etapaComoOChamadorLe(etapaDoFunil: string | undefined): string {
  const nome = etapaDoFunil?.trim();
  return nome !== undefined && nome.length > 0 ? `"${nome}"` : 'the pipeline\'s destination stage';
}

/** QUAL aviso o não-movimento produz — a decisão, separada de quem a grava. */
export function avisoDoEspelhoRecusado(input: {
  motivo: MirrorReason;
  detalhe: string;
  /**
   * O PASSO INTERNO do agente para onde ele quis levar o negócio
   * (`update.transition.to`: "lost", "qualifying").
   */
  etapaDeDestino: string;
  /** O NOME da etapa no funil do DONO (issue #3148) — o que o aviso mostra. */
  etapaDoFunil?: string;
}): AvisoDoEspelho | null {
  const { motivo, detalhe, etapaDeDestino, etapaDoFunil } = input;

  if (motivo === 'fora_do_escopo') {
    // Aviso PRÓPRIO, e não o de falha: nada quebrou — a regra funcionou.
    return {
      title: 'The assistant tried to organize a deal from a pipeline that isn\'t its own',
      body:
        `The assistant concluded this deal should go to ${etapaComoOChamadorLe(etapaDoFunil)}, but it doesn't look after the pipeline where the deal is (${detalhe}). Nobody touched the card. If it should look after that pipeline, mark that in the assistant's settings; if not, there's nothing to do.`,
      dedupe: DEDUPE_DO_ESPELHO,
    };
  }

  if (motivo === 'perda_sem_motivo') {
    // O assistente avançou o funil dele para uma etapa que, no funil do
    // cliente, fecha o negócio como PERDIDO — e perder exige um motivo, que é a …
    return {
      title: 'The assistant tried to mark a deal as lost — and that requires a reason',
      body:
        `The assistant concluded this deal should go to ${etapaComoOChamadorLe(etapaDoFunil)}, which in your pipeline is a loss stage. Losing a deal requires a reason, and the reason is the one the person working the deal recognizes — the assistant doesn't make one up. Nobody touched the card: it stays where it was. If the deal really was lost, open the card in the pipeline, use "Mark as lost" and enter the reason; if not, there's nothing to do.`,
      dedupe: DEDUPE_DO_ESPELHO,
    };
  }

  if (motivo === 'campos_obrigatorios') {
    // O assistente avançou o funil dele para uma etapa do funil do cliente que
    // declara `obrigatorio_em` — e o negócio não tem o campo preenchido.
    return {
      title: 'The assistant tried to move a deal — the pipeline requires fields first',
      body:
        `The assistant concluded this deal should go to ${etapaComoOChamadorLe(etapaDoFunil)}, but your pipeline requires some fields to be filled in before entering it. ${detalhe} Nobody touched the card: it stays where it was. Open the deal, fill in what's missing in the profile and move the card normally.`,
      dedupe: DEDUPE_DO_ESPELHO,
    };
  }

  if (MIRROR_WARN_ONLY.has(motivo)) return null;

  return {
    title: 'Espelho de stage no CRM falhou — funil possivelmente inconsistente',
    // ⚠️ AQUI o passo interno PODE continuar (issue #3148): este é o ramo de
    // INCIDENTE, e `lead_state avançou para "lost"` é diagnóstico de quem depura …
    body: `lead_state moved to "${etapaDeDestino}" in the harness, but crm_move_lead_stage failed (${motivo}: ${detalhe}). Reconcile the stage in the CRM manually.`,
    // Incidente TAMBÉM deduplica: o funil quebrado se repete a cada turno, e mil
    // cópias do mesmo incidente escondem o resto da Central tão bem quanto mil …
    dedupe: DEDUPE_DO_ESPELHO,
  };
}

/** Abre na Central o aviso do espelho recusado — a decisão E a gravação, juntas. */
export async function abreAvisoDoEspelhoRecusado(
  db: Parameters<typeof insertInboxItem>[0],
  tenantId: string,
  input: {
    /**
     * O NEGÓCIO que o espelho resolveu (`MirrorResult.negocioId`). Ausente quando
     * o sync não chegou a resolver um (banco fora, exceção):
     */
    negocioId?: string;
    motivo: MirrorReason;
    detalhe: string;
    /**
     * O PASSO INTERNO do agente (`update.transition.to`) — só diagnóstico de
     * incidente, nunca o texto para humano (issue #3148).
     */
    etapaDeDestino: string;
    /** O NOME da etapa no funil do dono — o que o aviso mostra (issue #3148). */
    etapaDoFunil?: string;
  },
): Promise<void> {
  const aviso = avisoDoEspelhoRecusado(input);
  // `null` é warn-only: estado legítimo do produto não vira item na Central.
  if (aviso === null) return;
  const ref = input.negocioId !== undefined ? { refKind: 'lead', refId: input.negocioId } : {};
  await insertInboxItem(
    db,
    tenantId,
    { kind: 'other', title: aviso.title, body: aviso.body, ...ref },
    aviso.dedupe,
  );
}

/** Injetável só para teste — em produção é sempre a implementação real. */
interface Deps {
  sync?: typeof sincronizaEstagioDoAgente;
}

export async function mirrorLeadStageToCrm(
  _db: Queryable,
  cfg: CrmEdgeConfig,
  input: {
    tenantId: string;
    leadId: string;
    toStage: LeadStage;
    reason?: string;
    /** Funis autorizados na versão publicada; ausente só no caminho legado. */
    pipelineIds?: readonly string[];
  },
  deps: Deps = {},
): Promise<MirrorResult> {
  const sync = deps.sync ?? sincronizaEstagioDoAgente;
  try {
    // `input.leadId` é o contact_id do CRM: o funil do agente é por CONTATO
    // (lead_state.contact_id) e quem resolve "qual negócio deste contato" é o …
    const r = await sync(cfg.supabase, {
      organizationId: input.tenantId,
      contactId: input.leadId,
      passo: input.toStage,
      ...(input.pipelineIds !== undefined ? { escopoDeFunis: input.pipelineIds } : {}),
    });

    if (r.moveu || r.motivo === 'ja_esta_la') return { ok: true };

    // Cada motivo vira o rótulo que DIZ A VERDADE sobre ele. Os três primeiros
    // são configuração/estado normal (warn-only, sem inbox);
    const traduz: Record<string, { reason: MirrorReason; detail: string }> = {
      sem_mapeamento: {
        reason: 'not_configured',
        detail: `no pipeline stage declares agent_stage_hint = "${input.toStage}"`,
      },
      sem_negocio: { reason: 'not_configured', detail: 'the contact has no open deal to move' },
      // O detalhe vem do sync (distingue "nenhum funil liberado" de "funil de
      // outro time") e é o que o aviso na Central mostra ao dono.
      fora_do_escopo: {
        reason: 'fora_do_escopo',
        detail: 'this assistant doesn\'t look after the pipeline where the deal is',
      },
      perda_sem_motivo: {
        reason: 'perda_sem_motivo',
        detail: 'the destination stage closes the deal as lost, and losing requires a reason the assistant can\'t choose',
      },
      // O `detalhe` do sync VENCE (linha abaixo) — ele já vem com os rótulos do
      // que falta, tirados da mesma função que monta os 422 das rotas.
      campos_obrigatorios: {
        reason: 'campos_obrigatorios',
        detail: 'the destination stage requires fields the deal doesn\'t have filled in',
      },
      ambiguo: {
        reason: 'not_configured',
        detail: 'the contact has more than one open deal — none was moved',
      },
      conflito_humano: {
        reason: 'human_conflict',
        detail: 'a human moved the card during the operation — their decision wins',
      },
      falha_de_escrita: {
        reason: 'crm_error',
        detail: `the card UPDATE failed: ${r.detalhe ?? 'sem detalhe'}`,
      },
      indisponivel: {
        reason: 'crm_unavailable',
        detail: `the CRM database didn't respond: ${r.detalhe ?? 'sem detalhe'}`,
      },
    };
    const t = traduz[r.motivo];
    // O nome da etapa do FUNIL acompanha a recusa quando o resolvedor o conhece
    // (issue #3148) — é ele que o aviso da Central mostra.
    const comNome = r.stageName !== undefined ? { stageName: r.stageName } : {};
    const negocio = r.leadId !== undefined ? { negocioId: r.leadId } : {};
    // O `detalhe` do sync VENCE o texto genérico da tabela quando existe:
    if (t && r.detalhe) return { ok: false, reason: t.reason, detail: r.detalhe, ...negocio, ...comNome };
    // Motivo desconhecido NÃO pode virar warn-only silencioso: rótulo novo sem
    // tradução aqui é bug de programação, e o inbox é onde ele aparece.
    if (!t) return { ok: false, reason: 'crm_error', detail: `untranslated reason: ${r.motivo}`, ...negocio };
    return { ok: false, ...t, ...negocio, ...comNome };
  } catch (err) {
    return {
      ok: false,
      reason: 'crm_error',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
