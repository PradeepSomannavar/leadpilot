import { followupGatilhoPresencaHandler } from "@/lib/followup/gatilho-presenca.handler";
import { followupGatilhoRetornoHandler } from "@/lib/followup/gatilho-retorno.handler";
/** Centralised handler registration for the event_log dispatcher. */

import { aiResponseHandler } from "@/workers/ai-response-worker.handler";
import { aiSentimentHandler } from "@/workers/ai-sentiment-worker.handler";
import { aiHandoffFromSentimentHandler } from "@/workers/ai-handoff-from-sentiment.handler";
import { ragIndexerHandler } from "@/workers/rag-indexer.handler";
import { lgpdExportHandler } from "@/workers/lgpd-export-worker.handler";
import { lgpdRedactHandler } from "@/workers/lgpd-redact-worker.handler";
import { automationRulesHandler } from "@/lib/automation/engine.handler";
import { followupReactivityHandler } from "@/lib/followup/reactivity.handler";
import { campaignReplyHandler } from "@/lib/campanhas/resposta.handler";
import { followupGatilhoEtapaHandler } from "@/lib/followup/gatilho-etapa.handler";
import { followupSaidaDaEtapaHandler } from "@/lib/followup/saida-da-etapa.handler";
import { followupGatilhoLeadHandler } from "@/lib/followup/gatilho-lead.handler";
import { followupGatilhoCasoHandler } from "@/lib/followup/gatilho-caso.handler";
import { casoNaCentralHandler } from "@/lib/escalacao/caso-na-central.handler";
import { mediaPersistHandler } from "@/workers/media-persist-worker.handler";
import { mediaDeriveHandler } from "@/workers/media-derive-worker.handler";
import { CHANNEL_CONSUMERS } from "@/lib/channels/consumidores";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { qualificationConversionHandler } from "@/lib/conversoes/qualificacao.handler";
import { metaStageConversionHandler } from "@/lib/conversoes/etapa-meta.handler";
import { metaLeadCreationConversionHandler } from "@/lib/conversoes/nascimento-meta.handler";
import { metaClickConversionHandler } from "@/lib/conversoes/clique-meta.handler";
import { saleConversionHandler } from "@/lib/conversoes/envio.handler";
import { avisoDeEtapaHandler } from "@/lib/leads/aviso-de-etapa.handler";
import { notifyPortfolioOwner } from "@/lib/carteira/aviso-ao-dono";
import { comandaDoGanhoHandler } from "@/lib/financeiro/comanda-do-ganho.handler";
import { avisoDeCasoAoSuporteHandler } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { avisoDeHandoffHandler } from "@/lib/escalacao/aviso-de-handoff.handler";
import { avisoDePropostaNoWhatsAppHandler } from "@/lib/propostas/aviso-no-whatsapp.handler";
import { appointmentNoticeOnWhatsAppHandler } from "@/lib/agenda/aviso-de-agendamento.handler";
import { billingSignalHandler } from "@/lib/cobranca/sinal.handler";
import { reenvioDesaceleradoHandler } from "@/lib/messaging/reenvio-desacelerado.handler";
import { registerHandler } from "@/lib/event-log/dispatcher";

let _registered = false;

export function ensureHandlersRegistered(): void {
  if (_registered) return;


  registerHandler(followupReactivityHandler);
  // Atribuição de resposta da campanha: logo depois da reatividade e ANTES do
  // LLM, pelo mesmo motivo dela — é escrita curta no banco, sem rede de …
  registerHandler(campaignReplyHandler);


  registerHandler(followupGatilhoRetornoHandler);
  registerHandler(aiResponseHandler);
  registerHandler(aiSentimentHandler);
  registerHandler(aiHandoffFromSentimentHandler);
  registerHandler(ragIndexerHandler);
  registerHandler(lgpdExportHandler);
  registerHandler(lgpdRedactHandler);
  registerHandler(automationRulesHandler);
  // A outra metade do mesmo evento: saiu da etapa, o toque que ela armou morre
  // (escrita curta no banco, idempotente pela linha do event_log).
  registerHandler(followupSaidaDaEtapaHandler);
  registerHandler(followupGatilhoEtapaHandler);


  registerHandler(avisoDeEtapaHandler);


  registerHandler(notifyPortfolioOwner);
  registerHandler(followupGatilhoLeadHandler);
  registerHandler(followupGatilhoCasoHandler);


  registerHandler(casoNaCentralHandler);
  // Escrita curta no banco, idempotente pelo vínculo do lead: abre a comanda
  // do negócio ganho (#1477).
  registerHandler(comandaDoGanhoHandler);
  registerHandler(followupGatilhoPresencaHandler);
  registerHandler(mediaPersistHandler);
  registerHandler(mediaDeriveHandler);

  for (const consumer of CHANNEL_CONSUMERS) registerHandler(consumer);
  registerHandler(webPushInboundHandler);


  registerHandler(billingSignalHandler);


  registerHandler(avisoDeCasoAoSuporteHandler);
  registerHandler(avisoDeHandoffHandler);


  registerHandler(avisoDePropostaNoWhatsAppHandler);


  registerHandler(appointmentNoticeOnWhatsAppHandler);


  registerHandler(reenvioDesaceleradoHandler);


  registerHandler(saleConversionHandler);
  registerHandler(qualificationConversionHandler);
  registerHandler(metaStageConversionHandler);
  registerHandler(metaLeadCreationConversionHandler);
  registerHandler(metaClickConversionHandler);
  _registered = true;
}
