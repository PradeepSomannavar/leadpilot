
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

      stageName?: string;

      negocioId?: string;
    };


export const MIRROR_WARN_ONLY: ReadonlySet<MirrorReason> = new Set<MirrorReason>([
  'not_configured',
  'human_conflict',
]);


export interface AvisoDoEspelho {
  title: string;
  body: string;

  dedupe: InboxDedupe;
}


const MIRROR_DEDUPE: InboxDedupe = 'kind_ref_e_titulo';


function stageAsCallerReads(pipelineStage: string | undefined): string {
  const name = pipelineStage?.trim();
  return name !== undefined && name.length > 0 ? `"${name}"` : 'the pipeline\'s destination stage';
}


export function avisoDoEspelhoRecusado(input: {
  motivo: MirrorReason;
  detalhe: string;

  etapaDeDestino: string;

  etapaDoFunil?: string;
}): AvisoDoEspelho | null {
  const { motivo: reason, detalhe: detail, etapaDeDestino: destinationStage, etapaDoFunil: pipelineStage } = input;

  if (reason === 'fora_do_escopo') {

    return {
      title: 'The assistant tried to organize a deal from a pipeline that isn\'t its own',
      body:
        `The assistant concluded this deal should go to ${stageAsCallerReads(pipelineStage)}, but it doesn't look after the pipeline where the deal is (${detail}). Nobody touched the card. If it should look after that pipeline, mark that in the assistant's settings; if not, there's nothing to do.`,
      dedupe: MIRROR_DEDUPE,
    };
  }

  if (reason === 'perda_sem_motivo') {


    return {
      title: 'The assistant tried to mark a deal as lost — and that requires a reason',
      body:
        `The assistant concluded this deal should go to ${stageAsCallerReads(pipelineStage)}, which in your pipeline is a loss stage. Losing a deal requires a reason, and the reason is the one the person working the deal recognizes — the assistant doesn't make one up. Nobody touched the card: it stays where it was. If the deal really was lost, open the card in the pipeline, use "Mark as lost" and enter the reason; if not, there's nothing to do.`,
      dedupe: MIRROR_DEDUPE,
    };
  }

  if (reason === 'campos_obrigatorios') {


    return {
      title: 'The assistant tried to move a deal — the pipeline requires fields first',
      body:
        `The assistant concluded this deal should go to ${stageAsCallerReads(pipelineStage)}, but your pipeline requires some fields to be filled in before entering it. ${detail} Nobody touched the card: it stays where it was. Open the deal, fill in what's missing in the profile and move the card normally.`,
      dedupe: MIRROR_DEDUPE,
    };
  }

  if (MIRROR_WARN_ONLY.has(reason)) return null;

  return {
    title: 'Espelho de stage no CRM falhou — funil possivelmente inconsistente',


    body: `lead_state moved to "${destinationStage}" in the harness, but crm_move_lead_stage failed (${reason}: ${detail}). Reconcile the stage in the CRM manually.`,


    dedupe: MIRROR_DEDUPE,
  };
}


export async function abreAvisoDoEspelhoRecusado(
  db: Parameters<typeof insertInboxItem>[0],
  tenantId: string,
  input: {

    negocioId?: string;
    motivo: MirrorReason;
    detalhe: string;

    etapaDeDestino: string;

    etapaDoFunil?: string;
  },
): Promise<void> {
  const warning = avisoDoEspelhoRecusado(input);

  if (warning === null) return;
  const ref = input.negocioId !== undefined ? { refKind: 'lead', refId: input.negocioId } : {};
  await insertInboxItem(
    db,
    tenantId,
    { kind: 'other', title: warning.title, body: warning.body, ...ref },
    warning.dedupe,
  );
}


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


    const r = await sync(cfg.supabase, {
      organizationId: input.tenantId,
      contactId: input.leadId,
      passo: input.toStage,
      ...(input.pipelineIds !== undefined ? { escopoDeFunis: input.pipelineIds } : {}),
    });

    if (r.moveu || r.motivo === 'ja_esta_la') return { ok: true };



    const translate: Record<string, { reason: MirrorReason; detail: string }> = {
      sem_mapeamento: {
        reason: 'not_configured',
        detail: `no pipeline stage declares agent_stage_hint = "${input.toStage}"`,
      },
      sem_negocio: { reason: 'not_configured', detail: 'the contact has no open deal to move' },


      fora_do_escopo: {
        reason: 'fora_do_escopo',
        detail: 'this assistant doesn\'t look after the pipeline where the deal is',
      },
      perda_sem_motivo: {
        reason: 'perda_sem_motivo',
        detail: 'the destination stage closes the deal as lost, and losing requires a reason the assistant can\'t choose',
      },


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
    const t = translate[r.motivo];


    const withName = r.stageName !== undefined ? { stageName: r.stageName } : {};
    const deal = r.leadId !== undefined ? { negocioId: r.leadId } : {};

    if (t && r.detalhe) return { ok: false, reason: t.reason, detail: r.detalhe, ...deal, ...withName };


    if (!t) return { ok: false, reason: 'crm_error', detail: `untranslated reason: ${r.motivo}`, ...deal };
    return { ok: false, ...t, ...deal, ...withName };
  } catch (err) {
    return {
      ok: false,
      reason: 'crm_error',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}
