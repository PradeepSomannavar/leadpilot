/**
 * O pedido humano usa a mesma recuperação limitada do texto solto (#3281).
 * Só o silêncio inicial sem oferta, veto ou falha ganha essa instrução; a
 * correção canônica continua cuidando do texto solto e do turno automático.
 */
import type { FinishReason } from 'ai';

export const INSTRUCAO_DO_PEDIDO_HUMANO =
  "A team member clicked \"Suggest reply\" and asked for a text for this conversation. The automatic turn could stay silent, but now there's a human request for a proposal. Call send_message once, in the conversation's language, with only the message meant for the customer. The content rules and the sending chain still apply: nothing reaches the customer without the approval of whoever asked.";

/** Sinais do primeiro turno, antes de ocupar a única recuperação disponível. */
export interface SinaisDoPedidoHumano {
  readonly candidatos: number;
  readonly propostas: number;
  readonly impedimentos: readonly string[];
  readonly tentativasDeEnvio: number;
  readonly textoEscrito: string;
  readonly inboundsSemResposta: number;
  readonly finishReason: FinishReason | undefined;
  readonly saidaTruncada: boolean;
  readonly tetoDePassosAtingido: boolean;
}

/** Só stop confirma silêncio normal; filtro/erro não autoriza pedir texto de novo. */
export function previaContinuaAtePropor(p: SinaisDoPedidoHumano): boolean {
  return (
    p.finishReason === 'stop' &&
    p.candidatos === 0 &&
    p.propostas === 0 &&
    p.impedimentos.length === 0 &&
    p.tentativasDeEnvio === 0 &&
    p.textoEscrito.trim() === '' &&
    p.inboundsSemResposta > 0 &&
    !p.saidaTruncada &&
    !p.tetoDePassosAtingido
  );
}
