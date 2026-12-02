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
import { campanhaRespostaHandler } from "@/lib/campanhas/resposta.handler";
import { followupGatilhoEtapaHandler } from "@/lib/followup/gatilho-etapa.handler";
import { followupSaidaDaEtapaHandler } from "@/lib/followup/saida-da-etapa.handler";
import { followupGatilhoLeadHandler } from "@/lib/followup/gatilho-lead.handler";
import { followupGatilhoCasoHandler } from "@/lib/followup/gatilho-caso.handler";
import { casoNaCentralHandler } from "@/lib/escalacao/caso-na-central.handler";
import { mediaPersistHandler } from "@/workers/media-persist-worker.handler";
import { mediaDeriveHandler } from "@/workers/media-derive-worker.handler";
import { CONSUMIDORES_DOS_CANAIS } from "@/lib/channels/consumidores";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { conversaoDeQualificacaoHandler } from "@/lib/conversoes/qualificacao.handler";
import { conversaoDeEtapaMetaHandler } from "@/lib/conversoes/etapa-meta.handler";
import { conversaoDeNascimentoMetaHandler } from "@/lib/conversoes/nascimento-meta.handler";
import { conversaoDeCliqueMetaHandler } from "@/lib/conversoes/clique-meta.handler";
import { conversaoDeVendaHandler } from "@/lib/conversoes/envio.handler";
import { avisoDeEtapaHandler } from "@/lib/leads/aviso-de-etapa.handler";
import { avisoAoDonoDaCarteira } from "@/lib/carteira/aviso-ao-dono";
import { comandaDoGanhoHandler } from "@/lib/financeiro/comanda-do-ganho.handler";
import { avisoDeCasoAoSuporteHandler } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { avisoDeHandoffHandler } from "@/lib/escalacao/aviso-de-handoff.handler";
import { avisoDePropostaNoWhatsAppHandler } from "@/lib/propostas/aviso-no-whatsapp.handler";
import { avisoDeAgendamentoNoWhatsAppHandler } from "@/lib/agenda/aviso-de-agendamento.handler";
import { cobrancaSinalHandler } from "@/lib/cobranca/sinal.handler";
import { reenvioDesaceleradoHandler } from "@/lib/messaging/reenvio-desacelerado.handler";
import { registerHandler } from "@/lib/event-log/dispatcher";

let _registered = false;

export function ensureHandlersRegistered(): void {
  if (_registered) return;


  registerHandler(followupReactivityHandler);
  // Atribuição de resposta da campanha: logo depois da reatividade e ANTES do
  // LLM, pelo mesmo motivo dela — é escrita curta no banco, sem rede de …
  registerHandler(campanhaRespostaHandler);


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


  registerHandler(avisoAoDonoDaCarteira);
  registerHandler(followupGatilhoLeadHandler);
  registerHandler(followupGatilhoCasoHandler);


  registerHandler(casoNaCentralHandler);
  // Escrita curta no banco, idempotente pelo vínculo do lead: abre a comanda
  // do negócio ganho (#1477).
  registerHandler(comandaDoGanhoHandler);
  registerHandler(followupGatilhoPresencaHandler);
  registerHandler(mediaPersistHandler);
  registerHandler(mediaDeriveHandler);

  for (const consumer of CONSUMIDORES_DOS_CANAIS) registerHandler(consumer);
  registerHandler(webPushInboundHandler);


  registerHandler(cobrancaSinalHandler);


  registerHandler(avisoDeCasoAoSuporteHandler);
  registerHandler(avisoDeHandoffHandler);


  registerHandler(avisoDePropostaNoWhatsAppHandler);


  registerHandler(avisoDeAgendamentoNoWhatsAppHandler);


  registerHandler(reenvioDesaceleradoHandler);


  registerHandler(conversaoDeVendaHandler);
  registerHandler(conversaoDeQualificacaoHandler);
  registerHandler(conversaoDeEtapaMetaHandler);
  registerHandler(conversaoDeNascimentoMetaHandler);
  registerHandler(conversaoDeCliqueMetaHandler);
  _registered = true;
}
