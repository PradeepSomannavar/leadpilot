"use client";

import { erroTecnicoConhecido, tipoDeErroConhecido } from "@/lib/automation/resultado-para-recibo";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import * as React from "react";
import { toast } from "sonner";
import { formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Check,
  X,
  SkipForward,
  ArrowsClockwise,
  PaperPlaneTilt,
  ClockCountdown,
} from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import {
  useAutomationRuns,
  useResendAutomationRun,
  type AutomationRuleRunRow,
  type AutomationRuleRunActionResult,
} from "@/hooks/webhooks/useAutomationRules";
import { ACTION_LABELS, type ActionType } from "./labels";
import { useT } from "@/hooks/i18n/useT";

function actionLabel(type: string, t: (texto: string) => string): string {
  return t(ACTION_LABELS[type as ActionType] ?? type);
}

function relativeCreatedAt(iso: string, locale: Locale): string {
  return formatDistanceToNowStrict(new Date(iso), { addSuffix: true, locale: locale });
}

function statusBadgeVariant(
  status: AutomationRuleRunRow["status"],
): "success" | "error" | "warning" | "info" {
  if (status === "success") return "success";
  if (status === "failed") return "error";
  if (status === "adiado") return "info";
  return "warning";
}

function statusBadgeLabel(status: AutomationRuleRunRow["status"], t: (texto: string) => string): string {
  if (status === "success") return t("Success");
  if (status === "failed") return t("Failed");
  // "Aguardando envio", e não "Aguardando horário": desde que o agregador passou
  // a marcar `adiado` também quando a mensagem ficou na fila do canal (número
  // desconectado, transporte não configurado), o rótulo antigo afirmava uma
  // causa — o relógio — que muitas vezes não é a certa. A causa exata aparece
  // na linha da ação, logo abaixo, onde ela pode ser específica.
  if (status === "adiado") return t("Waiting to send");
  return t("Partial");
}

/**
 * POR QUE a ação não aconteceu, em português.
 *
 * Os motivos técnicos vinham no `detail.reason` e NUNCA chegavam à tela: o ícone
 * de "pulou" aparecia sozinho, e quem montou a automação ficava sem saber se o
 * contato estava bloqueado, sem telefone, ou se a regra simplesmente não tinha
 * a quem escrever. `explicacao` é a frase que o backend já monta quando conhece
 * o caso (ver lib/automation/desfecho-do-envio.ts); este mapa cobre os motivos
 * que nascem no próprio executor.
 */
const MOTIVO_DA_PARADA: Record<string, string> = {
  internal_error: "We couldn't complete the action. Check the technical code in the details.",
  conta_de_email_indisponivel:
    "We couldn't read the company's email account. Check the connection in Settings › Brand and try again.",
  no_contact: "This lead came in without a linked contact, so there was no one to message.",
  contact_blocked: "The contact asked not to receive messages (opt-out).",
  no_phone: "The contact has no phone number on file.",
  /* #3813 — a escolha "não enviar" quando o contato tem horário marcado. O pulo
     é decisão de quem montou a regra/fluxo, não falha: a frase diz o motivo para
     quem lê a aba Atividade não confundir com erro. Emitido por
     lib/agenda/escolha-no-envio.ts (MOTIVO_DO_PULO). */
  compromisso_na_agenda:
    "The contact has an appointment on the calendar — this automation was set not to send when that happens.",
  missing_config: "Some setting for this action is missing — open the automation and review it.",
  fora_da_janela_de_envio:
    "It's outside the sending window configured for this number. The message will go out on its own when the window reopens.",
  aguardando_o_canal: "The message is queued and will go out as soon as the channel accepts it.",
  sem_agente_publicado:
    "The chosen agent has no published version. Publish it in AI Agents so the automation can use it.",
  ia_indisponivel:
    "AI isn't configured in this installation — add a key in AI Providers.",
  texto_vazio: "The AI didn't return any text. Review the context you wrote for it.",
  /*
   * Os motivos abaixo chegam à tela pelos mesmos dois canais que os de cima
   * (`detail.reason` e `action.error`) e NÃO tinham frase: quem opera a
   * automação lia o código cru. A lista não é mantida a olho —
   * `tests/unit/motivo-de-parada-tem-frase.test.ts` varre o que as ações emitem
   * e reprova motivo sem frase aqui, com arquivo e linha de quem o emitiu.
   */
  membro_indeterminado:
    "We couldn't tell who handles this contact: the system query failed at that moment (network or database), and it's not a configuration error. Try again in a few minutes.",
  user_not_in_org:
    "The person chosen as the owner isn't an agent on this team. Choose another person in the automation.",
  invalid_owner:
    "The person chosen as the owner can't handle conversations — their role is view-only. Choose an agent.",
  /* #2041 — o modo rodízio de `assign_owner`. Nascem em
     fn_automation_rodizio_atribuir e saem literais de lib/automation/actions/assign-owner.ts. */
  ninguem_disponivel:
    "No one in the rotation queue can receive leads right now: everyone is paused, has left the team, or is view-only. The lead was left without an owner.",
  fila_vazia: "This automation's rotation queue is empty. Open the automation and choose who joins the rotation.",
  sem_rodizio:
    "The automation was changed and no longer has the rotation that triggered this action. Nothing was assigned.",
  /* #3881 — a ação `define_sector`. `setor_id_ausente` nasce no executor da
     ação; `sem_conversa` também (negócio sem contato ou contato sem conversa
     aberta). As recusas da régua chegam pelo `error` e a frase delas é a
     deste mapa — o detalhe não leva `explicacao`, que venceria a tradução. */
  sector_id_ausente:
    "The Set department action has no department chosen. Open the automation and choose the conversation's department.",
  sem_conversa:
    "There's no open conversation to classify: this event's contact has no ongoing conversation. Nothing changed.",
  /* #3881 — as recusas da régua do setor. Cada uma é uma pergunta diferente
     para quem opera: a conversa sumiu, acabou, a fila não existe, quem escolheu
     foi uma pessoa, ou o banco não deixou gravar. */
  conversa_nao_encontrada:
    "The conversation no longer exists in this organization — nothing was changed.",
  conversa_encerrada:
    "The conversation is closed: it no longer accepts being classified into a department.",
  setor_inexistente:
    "The department chosen in the rule doesn't exist in this organization. Open the automation and choose a department from the list.",
  setor_manual_preservado:
    "The conversation was already classified by a person and the rule doesn't override that choice. Nothing changed.",
  limpeza_nao_permitida:
    "The action needs a destination department: only a person can leave the conversation without a department.",
  setores_desligados: "Support departments are turned off in this installation. Nothing changed.",
  falha_ao_gravar:
    "We couldn't save the conversation's department. Try again; if it persists, check the automation log.",
  lead_nao_encontrado: "This event's lead was not found in this organization, so no one was assigned.",
  /* #4297 — a automação que move para a etapa de perda SEM motivo. A recusa é a
     mesma do arrasto (#917, `decideMotivoDaPerda`), devolvida pelo executor como
     CÓDIGO: sem esta frase o operador lia `lost_reason_required` — ou, antes do
     conserto, "erro interno" — e não sabia o que fazer. */
  lost_reason_required:
    "This automation moves the card to a loss stage without saying the reason. Open the automation and choose the “Loss reason”.",
  /* #4297 — o outro lado da troca: a ação passou a devolver o CÓDIGO no lugar da
     frase (era a frase que virava `internal_error`), então quem traduz a recusa
     para o operador é este mapa. Sem esta linha o card parava e a Atividade
     mostrava só `required_fields_missing`. */
  required_fields_missing:
    "The destination stage requires fields the card doesn't have yet. Fill them in on the card and the automation moves it on the next pass.",
  /* #3804 — o destino dinâmico não achou ninguém: nem o dono do negócio, nem a
     carteira do cliente, nem o fallback servem. Emitido como `error` literal por
     lib/automation/actions/assign-owner.ts. */
  sem_destino:
    "Nobody could receive this deal: the owner and the customer's portfolio don't exist or are off the team, and the fallback couldn't take it either. The deal was left without an owner.",
  /* #3514 — a passagem SDR → Closer. O negócio JÁ mudou de dono nestes dois
     casos; a frase diz o que ficou para trás, senão a ação "falhou" esconde uma
     troca que aconteceu. Emitidos como `error` literal por
     lib/automation/actions/assign-owner.ts. */
  carteira_nao_passou:
    "The deal was handed to the chosen person, but the customer's portfolio wasn't: it and the conversations that would go along stay with the previous owner. The contact record shows who the owner is now.",
  conversas_nao_passaram:
    "The deal was handed to the chosen person, but the customer's open conversations that were with someone else weren't transferred: none changed owner. Transfer them from the conversation, if needed.",
  missing_input:
    "The action didn't receive what it needed (the event's lead or the configured person). Open the automation and review it.",
  no_tags: "This action has no tag selected. Open the automation and choose at least one.",
  nada_a_tirar: "None of the requested tags were there, so there was nothing to remove.",
  no_target: "The event that triggered the rule didn't include a lead or a contact to tag.",
  no_lead_or_contact: "The event that triggered the rule didn't include a lead to create or move.",
  cross_pipeline_move_not_allowed: "Moving a lead to another pipeline is turned off in this organization.",
  /*
   * #2769 — o caso específico do ganho, com frase própria: a porta está aberta
   * (a ação é permitida em `lead.won`), então "mover para outro funil está
   * desligado" seria mentira. O diagnóstico é outro e o conserto é uma linha:
   * apontar a ação para o funil de pós-venda. Emitido por
   * lib/automation/actions/create-or-move-lead.ts como `error`, o mesmo canal
   * de `cross_pipeline_move_not_allowed` (canal cobrado pela guarda da #1090).
   */
  continuacao_exige_outro_funil:
    "A won deal's continuation is only born in ANOTHER pipeline. Point this action at the post-sale pipeline — nothing was moved.",
  lead_already_transferred_in_event:
    "Another rule for this same event already moved the lead to another pipeline. The first rule wins; this one doesn't transfer it again.",
  flow_not_active:
    "The chosen pipeline isn't active, so the enrollment wasn't made. Activate the pipeline or choose another one in the automation.",
  live_enrollment_exists: "The contact is already in an active pipeline — this action doesn't enroll them twice.",
  /* #2647 — o roteiro de ATENDIMENTO alcançado pela MESMA ação. Os dois motivos
     nascem em lib/automation/actions/start-message-flow.ts e chegam pelos
     mesmos dois canais (`detail.reason` e `action.error`). */
  banco_do_roteiro_indisponivel:
    "The support script didn't start: this installation has no direct database connection configured, and that is what drives the script. Configure it and run the rule again.",
  modulo_desligado:
    "The support script didn't start: the Support flows module is turned off on this installation.",
  roteiro_nao_iniciado:
    "The support script didn't start for this contact: the flow may not be published, the contact may already have a script running, or may have finished this one and can't start it over.",
  same_flow: "The contact is already in this same flow — the automation doesn't restart it.",
  live_enrollment_paused:
    "The contact is in another flow paused by someone on the team, and the automation doesn't override that decision.",
  consent_declined: "The contact didn't authorize receiving marketing messages.",
  fora_do_pre_go_live:
    "This channel's number hasn't entered pre-go-live yet, so the message written by the AI won't go out through it.",
  numero_de_teste: "This number is marked as the channel's test number.",
  fora_da_lista_de_teste:
    "This number is outside the channel's test list, so the message written by the AI won't go out through it.",
  elegibilidade_indeterminada:
    "We couldn't tell whether this number can receive the AI's message: the query failed at that moment (network or database), and it's not a configuration error. Try again in a few minutes.",
  /*
   * #3274 — o veto da camada "valores e negociação só com a equipe" (#2877) na
   * MENSAGEM ESCRITA PELA IA. Nasce literal em
   * lib/automation/actions/send-ai-message.ts como `detail.reason`, o mesmo
   * código que a cadeia `before_send` usa; a conversa passa para a equipe.
   */
  commercial_requires_human:
    "This company left prices and negotiation to the team only, and the message written by the AI mentioned that: it wasn't sent and the conversation was handed to human support.",
  // Spec 34 — a automação não passa a conversa à equipe quando o cliente não
  // perguntou nada: reescreve uma vez e, barrada de novo, só não envia. Código
  // próprio, para a frase não aparecer em execução antiga que passou à equipe.
  commercial_requires_human_duas_tentativas:
    "This company left prices and negotiation to the team only, and the message written by the AI mentioned that in both attempts: nothing was sent, and the conversation stays with the AI.",
  // A mesma parada quando o orquestrador RECUSOU a passagem
  // (`passagem_para_a_equipe: false`): a frase acima afirmaria um handoff que
  // não houve.
  commercial_requires_human_sem_passagem:
    "This company left prices and negotiation to the team only, and the message written by the AI mentioned that: it wasn't sent. The conversation wasn't handed to the team in this run — open the conversation and check who will reply to the customer.",
  missing_url: "This webhook action has no address configured. Open the automation and fill it in.",
  unknown_action:
    "The rule uses an action type this installation doesn't have (it may have been removed in an update). Open the automation and choose another action.",
  /* #2974 — a decisão do MOTOR (não de uma ação): a regra tem "no máximo uma
     vez por contato" e este contato já a executou. Nasce em
     lib/automation/engine.ts, no run que registra a decisão de não rodar. */
  uma_vez_por_contato:
    "This automation is set to run at most once per contact, and this contact has already been through it. Nothing was sent now and nothing will be.",
  /* #2974, fatia 2 — a MESMA decisão do motor, pela outra régua: a regra tem um
     intervalo mínimo por contato e este contato passou por ela há menos tempo
     que isso. Nasce em lib/automation/engine.ts, no run do bloqueio. */
  intervalo_por_contato:
    "This automation doesn't repeat for the same contact within the configured interval, and this contact went through it more recently than that. Nothing was sent now; it applies again when the window ends.",
  /* Doc 301 = B — a IA mexeu no modo assistido. Nasce em
     lib/automation/parada-no-assistido.ts; o aviso na Central tem o botão. */
  parada_no_assistido:
    "This was triggered by the AI in assisted mode, and in assisted mode nothing reaches the customer without approval: this action was held. The notice in the Notification Center has the button to send it.",
  // #1528 — o motor pula atribuir/mover nos gatilhos do trigger (laço).
  acao_fecharia_laco:
    "With this trigger this action doesn't run: assigning an owner or moving the lead would fire the automation again, endlessly. Open the automation and remove the action.",
  /*
   * #1540 — a ação criar tarefa. Estes quatro não passam por literal nenhum
   * em lib/automation: nascem em lib/tarefas/criar-tarefa.ts como
   * `resultado.codigo` e chegam aqui pelo `reason` da ação (declaração em
   * ORIGENS, no teste da guarda). A guarda não os varre — o produtor só lê
   * propriedade chamada `reason`/`motivo`, e lá o nome é `codigo` —, então a
   * lista é escrita a mão aqui por quem conhece o caso: sem ela a tela
   * mostraria o código cru, que é o defeito da #1090.
   */
  sem_alvo:
    "The task wasn't created: the event that triggered the rule didn't bring a lead or a contact to attach it to.",
  sem_dono:
    "The task wasn't created: the person chosen as the owner couldn't be resolved for this task. Choose another owner in the automation.",
  titulo_vazio:
    "The task wasn't created: the title came out empty after filling in the text's fields. Write a title that doesn't depend only on data that was missing.",
  falha:
    "The task wasn't created: the database rejected the write. Try again in a few minutes; if it persists, open the task in the calendar to see the detail.",
  /*
   * #1752 — o PLANO de tarefas. Mesmo caminho dos quatro acima: nasce em
   * `lib/tarefas/plano.ts` como `resultado.codigo` e chega pelo `reason` da
   * ação `apply_task_plan` (declaração em ORIGENS, no teste da guarda). Só
   * este é novo — os outros quatro já têm frase por virem do criar-tarefa.
   */
  plano_nao_encontrado:
    "The plan wasn't applied: the plan chosen in this rule no longer exists in the organization's list. Open the automation and choose another plan.",
  /* #3727 — a ação set_lead_date_field: os seis motivos nascem em
     lib/automation/actions/set-lead-date-field.ts como `detail.reason`. */
  sem_compromisso:
    "The appointment date wasn't saved: the event that triggered the rule didn't include an appointment. Use this action with the “When someone attends the appointment” trigger.",
  data_do_compromisso_ilegivel:
    "The appointment date wasn't saved: the appointment time came in a format that couldn't be read.",
  sem_contato:
    "The appointment date wasn't saved: the appointment isn't linked to a contact, so there was no deal to save it to.",
  sem_negocio_aberto:
    "The appointment date wasn't saved: the contact has no open deal in the chosen pipeline. This action doesn't create a deal.",
  campo_nao_e_data:
    "The appointment date wasn't saved: the chosen field is no longer a deal date field in this pipeline. Open the automation and choose the field again.",
  sem_negocio:
    "The appointment date wasn't saved: the deal no longer exists in this organization.",
  /* #1970 — a ação ai_decide. Estes quatro nascem aqui em lib/automation/actions/ai-decide.ts
     e chegam ao run por `detail.reason`/`action.error` (mesmo casal de canais da guarda). */
  custo_de_token_nao_registrado:
    "The action didn't run: the rule was saved without declaring the AI spend (custo_de_token). Fix the rule through the API; this step doesn't have a screen yet.",
  config_invalida:
    "The action didn't run: the instruction or the options are incomplete. Open the automation and review the text and the alternatives.",
  escolha_fora_do_conjunto:
    "The AI returned an option that isn't in this action's list, so nothing was executed. Fix the rule's instruction to make the options clearer.",
  acao_alvo_desconhecida:
    "The chosen option points to an action this installation doesn't have (it may have been removed in an update). Open the automation and choose another action.",
  /* #2367 — o interruptor POR EMPRESA: o quinto motivo que nasce no mesmo arquivo,
     e o único que a tela pode consertar por aqui (o caminho está na própria frase). */
  ai_decide_desligado_na_empresa:
    "The action didn't run: this company's switch turned off all the AI-decides steps, so the model wasn't consulted and nothing was executed. Turn on the switch in Settings, on the Automations screen.",
  /* #2367 — o mesmo interruptor, mas ILEGÍVEL: erro de leitura não vira "ligado"
     (o operador pode ter desligado) nem "desligado" (a tela mentiria sobre quem). */
  ai_decide_interruptor_ilegivel:
    "The action didn't run: this company's AI switch couldn't be read right now, so the model wasn't consulted and nothing was executed. The next runs will try again.",
  /* vêm do decider (lib/automation/decider.ts) pelo mesmo `decisao.motivo`. */
  resposta_vazia: "The AI didn't return any choice among this action's options. Try again or fix the instruction.",
  sem_json: "The AI replied outside the expected format and nothing was executed. Try again in a few minutes.",
  escolha_ausente: "The AI replied without saying which option to choose, so nothing was executed. Try again or fix the instruction.",
  /*
   * Os motivos da ação 'Mensagem para a equipe' (notify_team, #2642): depois do
   * recorte do PR #2834 o aviso sai SÓ pelo WhatsApp do número cadastrado em
   * Avisos, então os motivos de e-mail que existiam aqui saíram com o caminho —
   * o e-mail para uma pessoa da equipe é o `send_email`, cujas frases estão no
   * bloco abaixo.
   */
  sem_numero_de_aviso_cadastrado: "The team alert has no number on file. Add it in Settings › Alerts.",
  canal_da_equipe_nao_encontrado: "The number on file for alerting the team is no longer among this organization's connections.",
  canal_sem_chave: "The team number's connection has no credential. Reconnect the number in Connections.",
  telefone_da_equipe_invalido: "The phone on file for alerting the team isn't valid for this channel. Fix it in Settings › Alerts.",
  whatsapp_falhou: "The team number's channel rejected the message just now. The automation tries again on the next trigger.",
  whatsapp_enviado: "The team was alerted on WhatsApp.",
  canal_nao_suportado: "The rule stores a channel that this action doesn't send to. Open the automation and save it again with the team's WhatsApp.",
  /* #2726 — a ação `send_email`. Os códigos nascem em
     lib/automation/actions/send-email.ts e chegam aos DOIS canais da tela:
     `detail.reason` nas recusas (pelo `para.motivo`, origem declarada em
     ORIGENS no teste da guarda — `no_contact`, `contact_blocked` e
     `consent_declined` já moravam aqui, `no_email` e `dono_sem_email` são
     novos) e `action.error` nos cinco códigos do provedor (pelo
     `codigoDaFalha`, literal no resultado). Sem frase aqui quem operava a
     automação lia o código cru.
     #2642 — o destinatário "membro da equipe" acrescenta os três motivos do
     vínculo conferido no envio (`sem_membro`, `membro_fora_da_equipe`,
     `membro_sem_email`) e `membro_indeterminado` quando a consulta não volta. */
  no_email: "The contact has no email on file, so there was no address to send to.",
  dono_sem_email:
    "The deal has no owner with an email on file, so there was no address to send to. Pick another recipient in the automation.",
  dono_fora_da_equipe:
    "The deal owner is no longer part of the team, so the email was not sent. Change the deal owner or pick another recipient in the automation.",
  sem_membro: "The rule doesn't have the chosen team member. Open the automation and choose who should receive it.",
  membro_fora_da_equipe:
    "The chosen person is no longer on the team, so the email wasn't sent. Choose another person in the automation.",
  membro_sem_email: "The chosen person has no email on file in their access.",
  email_nao_configurado:
    "No email is configured on this install: turn on the server in Admin › Email or connect the external sending service.",
  email_recusado:
    "The mail server rejected the message. The technical detail below carries the reason the provider returned.",
  email_limite_atingido:
    "The email provider capped sending because of volume. Try again later.",
  remetente_recusado:
    "The server rejected the sender address. Check the sender in Admin › Email.",
  dominio_nao_verificado:
    "The sender domain is not verified on Resend. Verify the domain in the Resend account and try again.",
};

/** Os moldes de `explicacaoDoDestino` (lib/automation/actions/assign-owner.ts), por destino. */
const MOLDE_DO_DESTINO: Record<string, string> = {
  responsavel_do_negocio: "Assigned to {nome}, the deal owner.",
  dono_da_carteira: "Assigned to {nome}, the customer's portfolio owner.",
  fallback_fixo: "No deal destination worked: assigned to {nome}, the fixed fallback person.",
};

function explicacaoDe(
  action: AutomationRuleRunActionResult,
  t: (texto: string) => string,
): string | null {
  const detail = action.detail ?? {};
  // A vez do rodízio (#2041) leva nome e posição: a frase pronta em
  // `explicacao` muda a cada lead e nunca casaria com o dicionário. Traduz o
  // molde e só depois cola os valores.
  if (typeof detail.nome === "string" && typeof detail.posicao === "number") {
    return t("{nome}'s turn, position {posicao} in the rotation queue.")
      .replace("{nome}", detail.nome)
      .replace("{posicao}", String(detail.posicao));
  }
  // O destino dinâmico (#3804) tem o mesmo problema do rodízio: a frase pronta
  // leva o nome de quem recebeu. O molde vem de QUAL destino decidiu.
  const destino = typeof detail.destino === "string" ? detail.destino : null;
  if (destino && MOLDE_DO_DESTINO[destino] && typeof detail.nome === "string") {
    return t(MOLDE_DO_DESTINO[destino]).replace("{nome}", detail.nome);
  }
  if (typeof detail.explicacao === "string") return t(detail.explicacao);
  // O motivo chega por DOIS canais: `detail.reason` (quem monta o detalhe) e
  // `action.error` (quem devolve só o código — `user_not_in_org` e
  // `invalid_owner` são assim). Consultar só o primeiro deixava esses dois como
  // código cru na tela, mesmo com frase no mapa (issue #1090).
  const doDetalhe = typeof detail.reason === "string" ? detail.reason : null;
  const doErro = typeof action.error === "string" ? action.error : null;
  const motivo = doDetalhe ?? doErro;
  if (motivo && MOTIVO_DA_PARADA[motivo]) return t(MOTIVO_DA_PARADA[motivo]);
  // Exceção estruturada: o código continua no detalhe para suporte; a leitura
  // principal não pode virar ECONNRESET no lugar de uma frase para quem opera.
  if (tipoDeErroConhecido(detail.error_type) && erroTecnicoConhecido(detail.error_code)) {
    return t(MOTIVO_DA_PARADA.internal_error ?? "That action didn't work.");
  }
  return motivo;
}

/**
 * O detalhe técnico continua ajudando o suporte (#1090), com código e classe.
 * Mensagem livre de provedor pode citar e-mail/telefone (#3267); os novos
 * recibos passam pelo serializador antes de gravar, preservando motivos e IDs.
 * As duas grafias legadas (`erro`/`error`) continuam legíveis até o saneamento
 * do histórico. O texto principal em português permanece antes do detalhe.
 */
function detalheTecnicoDe(action: AutomationRuleRunActionResult): string | null {
  const detail = action.detail ?? {};
  if (erroTecnicoConhecido(detail.error_code)) {
    const classe = tipoDeErroConhecido(detail.error_type) ? detail.error_type : null;
    return [classe, detail.error_code].filter(Boolean).join(" · ");
  }
  for (const chave of ["erro", "error"]) {
    const valor = detail[chave];
    if (typeof valor === "string" && valor.trim()) return valor.trim();
  }
  return null;
}

/** Spec 34 — o que a trava barrou, na execução que escreveu duas vezes e não enviou. */
function textosBarradosDe(action: AutomationRuleRunActionResult): { textos: string[]; trecho: string | null } | null {
  const detail = action.detail ?? {};
  const textos = Array.isArray(detail.textos_barrados)
    ? detail.textos_barrados.filter((x): x is string => typeof x === "string" && x.trim() !== "")
    : [];
  if (textos.length === 0) return null;
  return { textos, trecho: typeof detail.trecho === "string" && detail.trecho ? detail.trecho : null };
}

function horarioDeRetorno(action: AutomationRuleRunActionResult, idioma: string): string | null {
  const retryAt = action.detail?.retry_at;
  if (typeof retryAt !== "string") return null;
  const quando = new Date(retryAt);
  if (Number.isNaN(quando.getTime())) return null;
  return quando.toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" });
}

function ActionLine({ action, run }: { action: AutomationRuleRunActionResult; run: AutomationRuleRunRow }) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  const resend = useResendAutomationRun();

  const icon =
    action.status === "success" ? (
      <Check className="h-4 w-4 shrink-0 text-success" />
    ) : action.status === "failed" ? (
      <X className="h-4 w-4 shrink-0 text-error" />
    ) : action.status === "postponed" ? (
      <ClockCountdown className="h-4 w-4 shrink-0 text-muted-foreground" />
    ) : (
      <SkipForward className="h-4 w-4 shrink-0 text-muted-foreground" />
    );

  // A explicação vale TAMBÉM em `failed` — era aqui que os motivos da ação de
  // IA (`sem_agente_publicado`, `ia_indisponivel`, `texto_vazio`) morriam: eles
  // chegam em `action.error` como CÓDIGO, o ramo de falha imprime `error` cru, e
  // o mapa de frases logo acima nunca era consultado. Escrever as frases e não
  // ligá-las é o mesmo que não tê-las.
  const explicacao = explicacaoDe(action, t);
  const detalheTecnico = detalheTecnicoDe(action);
  const retorno = horarioDeRetorno(action, tagDoIdioma);
  const barrados = textosBarradosDe(action);

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-sm">
        {icon}
        <span>{actionLabel(action.type, t)}</span>
      </div>
      {action.status === "failed" ? (
        // `action.error` é texto de fora (resposta do webhook externo) — sem
        // tamanho garantido. `flex-wrap` + `break-words` impedem que um erro
        // comprido empurre o botão "Reenviar" pra fora da tela.
        <div className="ml-6 flex flex-wrap items-center justify-between gap-2 rounded-sm bg-muted px-2 py-1.5">
          <div className="min-w-0 space-y-0.5">
            <p className="break-words text-xs text-muted-foreground">
              {/* A frase ANTES do código cru. `action.error` já é texto de gente
                  nas falhas de envio (desfechoDoEnvio traduz), mas nas falhas da
                  IA ele é o código (`sem_agente_publicado`) — e é para esses que
                  `explicacao` existe. O `??` mantém o erro do webhook externo,
                  que não tem tradução possível e é a única pista real. */}
              {explicacao ?? action.error ?? t("That action didn't work.")}
            </p>
            {detalheTecnico ? (
              // Subordinado à frase, e não no lugar dela: ver a decisão escrita
              // em `detalheTecnicoDe`.
              <p className="break-words text-[11px] text-muted-foreground">
                {t("Technical detail:")} {detalheTecnico}
              </p>
            ) : null}
          </div>
          {action.type === "call_webhook" ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="shrink-0"
              disabled={resend.isPending}
              onClick={() =>
                resend.mutate(run.id, {
                  onSuccess: () => toast.success(t("Resent.")),
                })
              }
            >
              <PaperPlaneTilt /> {t("Resend")}
            </Button>
          ) : null}
        </div>
      ) : explicacao ? (
        // Pular e adiar também precisam de razão visível: o ícone sozinho fazia
        // "não fiz nada" parecer "fiz e deu certo, só sem alarde".
        <div className="ml-6 rounded-sm bg-muted px-2 py-1.5">
          <p className="break-words text-xs text-muted-foreground">
            {explicacao}
            {retorno ? ` ${t("Retrying in")} ${retorno}.` : null}
          </p>
          {barrados ? (
            <div className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
              {barrados.textos.map((texto, i) => (
                <p key={i} className="break-words">
                  {t("Blocked text:")} {texto}
                </p>
              ))}
              {barrados.trecho ? (
                <p className="break-words">
                  {t("Excerpt that triggered the safeguard:")} {barrados.trecho}
                </p>
              ) : null}
            </div>
          ) : null}
          {detalheTecnico ? (
            <p className="break-words text-[11px] text-muted-foreground">
              {t("Technical detail:")} {detalheTecnico}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function ActivityTab() {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const { data, isLoading, refetch, isRefetching } = useAutomationRuns();
  const runs = data?.data ?? [];

  return (
    <div className="space-y-4 pt-4">
      <div className="flex sm:justify-end">
        <Button
          type="button"
          variant="secondary"
          onClick={() => refetch()}
          disabled={isRefetching}
          className="w-full sm:w-auto"
        >
          <ArrowsClockwise className={cn(isRefetching && "animate-spin")} /> {t("Refresh")}
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : runs.length === 0 ? (
        <div className="flex justify-center pt-10">
          <Card className="max-w-md">
            <CardContent className="pt-6 text-center text-sm text-muted-foreground">
              {t(
                "No automation has run yet. As soon as an active rule triggers, the history will appear here.",
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-3">
          {runs.map((run) => (
            <Card key={run.id}>
              <CardHeader className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="truncate text-sm">
                    {run.automation_rules?.name ?? t("Automation removed")}
                  </CardTitle>
                  <Badge variant={statusBadgeVariant(run.status)}>{statusBadgeLabel(run.status, t)}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">{relativeCreatedAt(run.created_at, localeDaData)}</p>
              </CardHeader>
              <CardContent className="space-y-2">
                {run.actions_result.map((action, idx) => (
                  <ActionLine key={idx} action={action} run={run} />
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
