import type { CustomerServiceContext, CustomerServiceSource } from '../../agent/customer-service-context';
import { scrubMessage } from '@/lib/sentry/scrub';

/** Allowlist externa: aliases locais, sem IDs correlacionáveis ou referências internas. */
export function projectCustomerServiceContext(ctx: CustomerServiceContext): Record<string, unknown> {
  const source = (item: CustomerServiceSource, i: number) => ({ referencia: `fonte_${i + 1}`, origem: item.origem, sujeito: item.sujeito, em: item.em, estado: item.estado, dados: item.dados });
  const result = { versao: 1, perfil: ctx.perfil.map(source), decisoes: ctx.decisoes.map(source), operacoes: ctx.operacoes.map(source), continuidade: ctx.continuidade.map(source), cobertura: ctx.cobertura,
    ...(ctx.pedido ? { pedido_canonico: { estado:ctx.pedido.estado,tipo_turno:ctx.pedido.tipoTurno,gatilho_em:ctx.pedido.gatilhoEm,
      significado:ctx.pedido.tipoTurno==='case_reply_turn'?'evento_humano_sobre_pedido_original_nao_nova_mensagem_cliente':'gatilho_real_do_job',
      mensagem:ctx.pedido.mensagem?{texto:ctx.pedido.mensagem.text,em:ctx.pedido.mensagem.at,origem:ctx.pedido.mensagem.origem}:null } } : {}) };
  // UUIDs em texto livre também são internos; scrubMessage preserva UUIDs por desenho.
  return JSON.parse(scrubMessage(JSON.stringify(result)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[referencia_interna]')) as Record<string, unknown>;
}
