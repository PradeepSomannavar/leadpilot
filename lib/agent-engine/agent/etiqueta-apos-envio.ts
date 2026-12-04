
import type pg from 'pg';

import { etiquetarNegocioComProdutoApresentado } from '@/lib/leads/etiqueta-do-produto-apresentado';

import type { ChannelSendResult } from '../channel-adapter';
import type { Logger } from '../obs/logger';

export async function etiquetarProdutoAposEnvio(
  pool: pg.Pool,
  log: Logger,
  input: {

    preview: boolean;

    produtoApresentado: string | null;
    outcome: ChannelSendResult;
    tenantId: string;

    contactId: string;
    agentId: string | null;
  },
  tag: typeof etiquetarNegocioComProdutoApresentado = etiquetarNegocioComProdutoApresentado,
): Promise<void> {
  const { outcome } = input;
  if (input.preview || input.produtoApresentado === null) return;
  if (outcome.kind !== 'sent' && outcome.kind !== 'already_sent') return;
  try {
    const r = await tag(pool, {
      organizationId: input.tenantId,
      contactId: input.contactId,
      codigo: input.produtoApresentado,
      agentId: input.agentId,
      messageId: outcome.messageId,
    });
    if (r.etiquetou) {
      log.info('negócio etiquetado com o produto apresentado', {
        lead_id: r.leadId,
        etiqueta: r.etiqueta,
        ...(r.falhasDoRastro.length > 0 ? { falhas_do_rastro: r.falhasDoRastro } : {}),
      });
    } else {
      log.info('produto apresentado sem etiqueta no negócio', {
        motivo: r.motivo,
        ...(r.leadId ? { lead_id: r.leadId } : {}),
        ...(r.etiqueta ? { etiqueta: r.etiqueta } : {}),
      });
    }
  } catch (err) {
    log.warn('falha ao etiquetar o negócio com o produto apresentado (segue)', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 120),
    });
  }
}
