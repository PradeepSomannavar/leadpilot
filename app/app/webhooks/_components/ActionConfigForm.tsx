"use client";

import { useT } from "@/hooks/i18n/useT";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { Input } from "@/components/ui/input";
import { PreviaComValores } from "@/components/variaveis/PreviaComValores";
import { SeletorDeVariavel, type AtalhoDeVariavel } from "@/components/variaveis/SeletorDeVariavel";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePipelines, usePipelineStages } from "@/hooks/webhooks/useWebhookSources";
import { useAgentsList } from "@/hooks/ai/useAgents";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useAssignableMembers, type AssignableMember } from "@/hooks/inbox/useAssignableMembers";
import { useSectors } from "@/hooks/team/useSectors";
import { useDefaultPipeline } from "@/hooks/pipelines/useDefaultPipeline";
import {
  CHAVE_DA_ESCOLHA,
  ESCOLHA_PADRAO,
  lerEscolhaNoEnvio,
  type EscolhaNoEnvio,
} from "@/lib/agenda/escolha-no-envio";
import { EscolhaQuandoHaCompromisso } from "@/components/agenda/EscolhaQuandoHaCompromisso";
import { camposDeDataDoNegocio, camposDoFunil } from "@/lib/leads/campos-do-funil";
import { motivosDoFunil, opcoesDeMotivoDePerda } from "@/lib/leads/motivos-de-perda-do-funil";
import { rotuloDoMotivoDePerda } from "@/lib/schemas/leads";
import { apiClient } from "@/lib/api/client";
import { useAuth } from "@/hooks/auth/AuthProvider";
import {
  followupFlowsListQueryKey,
  type FollowupFlowPointerRow,
} from "@/hooks/followup/useFollowupFlows";
import type { PlanoDeTarefas } from "@/lib/tarefas/plano";
import { CaretDown, CaretUp, Pause, Play, X } from "@/lib/ui/icons";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";
import {
  CAMPOS_DE_ETIQUETA_GOOGLE_ADS,
  ROTULOS_DE_ETIQUETA_GOOGLE_ADS,
  type CampoDeEtiquetaGoogleAds,
} from "@/lib/automation/etiquetas-google-ads";

/**
 * #2041 — uma pessoa fixa (a forma de sempre, sem `modo`) ou um rodízio, em que
 * a posição na `fila` é a ordem. Mesma forma do `configDoAtribuirSchema` da API.
 */
export type ConfigDoAtribuir =
  | {
      modo?: "fixo";
      user_id: string;
      /**
       * #3514 — a passagem SDR → Closer. O negócio muda de dono sempre; estas
       * duas caixas decidem se o CLIENTE vai junto. Desligadas por padrão, e
       * `undefined` (não `false`) é o que está gravado nas regras de antes: o
       * payload antigo continua idêntico.
       */
      contato?: boolean;
      conversas?: boolean;
    }
  | { modo: "rodizio"; fila: FilaDaAtribuicao }
  /**
   * #3804 — o destino dinâmico: quem recebe é o que o NEGÓCIO já tem
   * (responsável e/ou dono da carteira do cliente), e o `fallback` decide quando
   * ninguém serve. Mesma forma do `configDoAtribuirSchema` da API.
   */
  | {
      modo: "destino";
      destinos: DestinoDoAtribuir[];
      fallback:
        | { modo: "fixo"; user_id: string }
        | { modo: "rodizio"; fila: FilaDaAtribuicao };
      contato?: boolean;
      conversas?: boolean;
    };

/** Uma pessoa da fila do rodízio — a posição no array é a ordem da vez. */
export type FilaDaAtribuicao = Array<{ user_id: string; pausado: boolean }>;

/** O `config` quando o modo é o destino dinâmico (#3804). */
export type ConfigDoDestino = Extract<ConfigDoAtribuir, { modo: "destino" }>;

/** Os três jeitos de a ação escolher quem recebe. */
export type ModoDaAtribuicao = "fixo" | "rodizio" | "destino";

/**
 * Os destinos do #3804, na ordem em que são tentados — o MESMO vocabulário de
 * `DESTINOS_DO_ATRIBUTO` no schema da API (`lib/schemas/webhooks`). Aqui como
 * constante própria para a tela não puxar o zod para o bundle do cliente.
 */
export const DESTINOS_DO_ATRIBUIR = ["responsavel_do_negocio", "dono_da_carteira"] as const;
export type DestinoDoAtribuir = (typeof DESTINOS_DO_ATRIBUIR)[number];

export type ActionItem =
  | {
      type: "create_or_move_lead";
      config: {
        pipeline_id: string;
        stage_id: string;
        /**
         * #4297 — o motivo da perda, exigido quando a etapa de destino é de
         * perda (`is_lost`). O valor é o mesmo que o arrasto grava: canônico do
         * produto ou um dos motivos cadastrados no funil. Ausente = regra que
         * não passa por etapa de perda (ou regra antiga, que falha com o código
         * real no recibo).
         */
        lost_reason?: string;
      };
    }
  | {
      type: "send_whatsapp_message";
      config: {
        channel_session_id: string;
        template: string;
        media_url?: string | null;
        /** #3813 — o que o passo faz com quem tem horário marcado. Ausente = `adiar`. */
        quando_ha_compromisso?: EscolhaNoEnvio;
      };
    }
  // #2726 — o e-mail de saída: mesmo campo que a irmã de WhatsApp (`assunto`/
  // `corpo` no lugar do `template`), e `email_fixo` só preenche quando o
  // destinatário é o endereço gravado na regra. `membro_id` só preenche no
  // destinatário "membro da equipe" (#2642, recorte do PR #2834).
  | {
      type: "send_email";
      config: {
        destinatario: "contato" | "dono_do_lead" | "membro_da_equipe" | "fixo";
        email_fixo: string;
        membro_id: string;
        assunto: string;
        corpo: string;
        formato: string;
      };
    }
  | {
      type: "send_ai_message";
      config: {
        agent_id: string;
        channel_session_id: string;
        instruction: string;
        /** #3813 — mesma escolha da irmã de WhatsApp. Ausente = `adiar`. */
        quando_ha_compromisso?: EscolhaNoEnvio;
      };
    }
  | {
      type: "add_tag";
      config: { tags: string[]; destino?: "card" | "contato"; google_ads_fields?: CampoDeEtiquetaGoogleAds[] };
    }
  | {
      type: "remove_tag";
      config: { tags: string[]; destino?: "card" | "contato" };
    }
  | { type: "assign_owner"; config: ConfigDoAtribuir }
  | { type: "call_webhook"; config: { url: string; secret?: string; secret_enc?: string; include_owner?: boolean } }
  | {
      type: "start_message_flow";
      config: { flow_pointer_id: string; surface?: "followup" | "atendimento"; replace_live_flow?: boolean };
    }
  // #1540 — o lembrete interno: mesmos campos do schema da API e do nó de fluxo.
  | {
      type: "create_task";
      config: {
        titulo: string;
        vence_em_dias: number;
        atribuir_a: "dono_do_lead" | { usuario_id: string };
        prioridade: string;
      };
    }
  // #1752 — a SEQUÊNCIA: o plano mora em `organizations.settings.task_plans`,
  // e o editor só escolhe QUAL deles aplicar. `plano_id` é o id do JSON (não
  // uuid) — mesmos campos do schema da API e da ação `apply_task_plan`.
  | { type: "apply_task_plan"; config: { plano_id: string } }
  // #3727 — a data do atendimento vai para um campo de DATA do negócio; quem
  // conta os dias é a regra do gatilho de data do funil (#989). Mesmos campos
  // do schema da API: o funil dono do campo e a CHAVE do campo.
  | { type: "set_lead_date_field"; config: { pipeline_id: string; campo: string } }
  // #2642 — o destino é o WhatsApp que o ADMIN já registrou em Avisos. Por
  // isso não existe campo de número, de endereço, de pessoa nem de canal: a
  // configuração guarda só o canal, e é o executor que lê o destino
  // cadastrado. Mesmos campos do schema da API.
  | { type: "notify_team"; config: { canal: "whatsapp" } }
  // #3881 — a conversa vai para um SETOR. Mesmos campos do schema da API: o
  // setor escolhido e a caixa (desligada por padrão) que autoriza a regra a
  // reclassificar o que uma pessoa classificou à mão.
  | { type: "define_sector"; config: { sector_id: string; sobrescrever_setor_manual?: boolean } };

export function defaultActionConfig(type: ActionItem["type"]): ActionItem {
  switch (type) {
    case "create_or_move_lead":
      return { type, config: { pipeline_id: "", stage_id: "" } };
    case "send_whatsapp_message":
      return { type, config: { channel_session_id: "", template: "" } };
    // #2726 — o e-mail de saída: a MESMA forma que o schema da API exige
    // (`formato` sempre presente, porque a tela desenha a escolha).
    case "send_email":
      return {
        type,
        config: {
          destinatario: "contato",
          email_fixo: "",
          membro_id: "",
          assunto: "",
          corpo: "",
          formato: "texto",
        },
      };
    case "send_ai_message":
      return { type, config: { agent_id: "", channel_session_id: "", instruction: "" } };
    case "add_tag":
    case "remove_tag":
      return { type, config: { tags: [] } };
    case "assign_owner":
      return { type, config: { user_id: "" } };
    case "call_webhook":
      return { type, config: { url: "" } };
    case "start_message_flow":
      // #2647 — o padrão é follow-up, o comportamento de sempre; `atendimento`
      // é a opção que quem monta a regra escolhe, e só ela muda o caminho.
      return { type, config: { flow_pointer_id: "", surface: "followup" } };
    // #1540 — o lembrete interno: mesma forma que o schema da API exige.
    case "create_task":
      return {
        type,
        config: { titulo: "", vence_em_dias: 1, atribuir_a: "dono_do_lead", prioridade: "medium" },
      };
    case "apply_task_plan":
      return { type, config: { plano_id: "" } };
    // #3727 — o funil dono do campo e a chave dele. `campo` nasce vazio e só é
    // preenchido depois de escolher o funil: a lista de campos é DELE.
    case "set_lead_date_field":
      return { type, config: { pipeline_id: "", campo: "" } };
    // #2642 — o destino é o WhatsApp que o ADMIN cadastrou em Avisos, e só
    // ele: depois do recorte do PR #2834 não há pessoa nem canal a escolher, e
    // por isso o `config` guarda apenas o canal (o schema exige o literal).
    case "notify_team":
      return { type, config: { canal: "whatsapp" } };
    // #3881 — o setor nasce vazio: a lista é da INSTALAÇÃO (módulo `setores`) e
    // quem escolhe é quem monta a regra. Sem escolha, a regra falha nomeada no
    // disparo (`sector_id_ausente`) em vez de gravar qualquer coisa.
    case "define_sector":
      return { type, config: { sector_id: "" } };
  }
}

interface FormProps<T> {
  config: T;
  onChange: (config: T) => void;
}

/**
 * O CONFIG DO PASSO com a escolha nova — preservando o resto.
 *
 * #3813 — a escolha mora no `config` do PASSO que envia, e não no
 * `trigger_config`: é de lá que `lerEscolhaNoEnvio` a lê no disparo
 * (`send-whatsapp.ts:24`, `send-ai-message.ts:64`), e gravar no gatilho daria
 * uma tela que o motor não obedece. Cada passo tem a sua — a mesma regra pode
 * adiar o lembrete de cobrança e mandar o pós-atendimento na hora.
 *
 * `...config` é o que impede a escolha de apagar o número, a mensagem e a
 * mídia que a pessoa acabou de preencher. `adiar` é o padrão declarado da
 * leitura tolerante, então voltar para ele REMOVE a chave: a regra de antes
 * desta entrega não a tem, e um payload sem ela é byte a byte o de sempre.
 *
 * (A lista de opções e o rádio vivem em
 * `components/agenda/EscolhaQuandoHaCompromisso` — a MESMA tela serve ao
 * follow-up do agente desde esta entrega.)
 */
function configComEscolha<T extends object>(config: T, escolha: EscolhaNoEnvio): T {
  const { [CHAVE_DA_ESCOLHA]: _anterior, ...resto } = config as Record<string, unknown>;
  return (
    escolha === ESCOLHA_PADRAO ? resto : { ...resto, [CHAVE_DA_ESCOLHA]: escolha }
  ) as T;
}


function CreateOrMoveLeadForm({
  config,
  onChange,
}: FormProps<{ pipeline_id: string; stage_id: string; lost_reason?: string }>) {
  const t = useT();
  const { data: pipelinesRes, isLoading: pipelinesLoading } = usePipelines();
  const { data: boardRes, isLoading: stagesLoading } = usePipelineStages(
    config.pipeline_id || null,
  );
  const pipelines = pipelinesRes?.data ?? [];
  const stages = boardRes?.data?.stages ?? [];
  const funil = pipelines.find((p) => p.id === config.pipeline_id) ?? null;
  /**
   * #4297 — A ETAPA DE DESTINO FECHA O NEGÓCIO COMO PERDA?
   *
   * É a MESMA coluna que o #917 lê no servidor (`is_lost`), e a lista de
   * motivos é a MESMA do arrasto (`opcoesDeMotivoDePerda` sobre os
   * `settings.lost_reasons` do funil): canônicos do produto, ou os que o
   * operador cadastrou em Configurações › Funis. Redigitar a lista aqui faria a
   * regra oferecer um motivo que o banco recusa no clique.
   */
  const etapaDePerda = stages.find((s) => s.id === config.stage_id)?.is_lost === true;
  const motivos = opcoesDeMotivoDePerda(motivosDoFunil(funil?.settings ?? null));

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="space-y-1">
        <Label>{t("Pipeline")}</Label>
        <Select
          value={config.pipeline_id}
          onValueChange={(v) => onChange({ pipeline_id: v, stage_id: "" })}
          disabled={pipelinesLoading}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("Choose the pipeline")} />
          </SelectTrigger>
          <SelectContent>
            {pipelines.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>{t("Stage")}</Label>
        <Select
          value={config.stage_id}
          onValueChange={(v) => {
            if (stages.find((s) => s.id === v)?.is_lost !== true) {
              // Sair da etapa de perda tira o motivo junto: guardar um motivo
              // numa ação que não perde nada é dado morto, e ele voltaria a
              // valer sozinho se alguém trocasse a etapa de novo.
              onChange({ pipeline_id: config.pipeline_id, stage_id: v });
              return;
            }
            onChange({ ...config, stage_id: v });
          }}
          disabled={!config.pipeline_id || stagesLoading}
        >
          <SelectTrigger>
            <SelectValue
              placeholder={config.pipeline_id ? t("Choose the stage") : t("Choose the pipeline first")}
            />
          </SelectTrigger>
          <SelectContent>
            {stages.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {etapaDePerda ? (
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`motivo-da-perda-${config.stage_id}`}>{t("Loss reason")}</Label>
          <Select
            value={config.lost_reason ?? ""}
            onValueChange={(v) => onChange({ ...config, lost_reason: v })}
          >
            <SelectTrigger id={`motivo-da-perda-${config.stage_id}`}>
              <SelectValue placeholder={t("Choose the loss reason")} />
            </SelectTrigger>
            <SelectContent>
              {motivos.map((opcao) => (
                <SelectItem key={opcao.valor} value={opcao.valor}>
                  {/* Motivo cadastrado pelo operador é DADO, não interface:
                      aparece como ele escreveu, em qualquer idioma. O canônico
                      é texto do produto e passa por t(), pelo mesmo rótulo do
                      diálogo de perda (`rotuloDoMotivoDePerda`). */}
                  {opcao.doFunil ? opcao.valor : t(rotuloDoMotivoDePerda(opcao.valor))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {t("This stage closes the deal as lost: the automation needs to say why.")}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * O que a automação oferece além do catálogo (#3687): o título do card e os
 * campos que a organização criou no funil. Os campos NÃO entram no catálogo: a
 * chave nasce em runtime, e o rótulo é texto que a pessoa escreveu — dado não se
 * traduz.
 *
 * `{{lead.title}}` está aqui porque o catálogo só conhece o CURINGA `lead.*`, e
 * curinga não é token: o seletor o mostra como dica, nunca como item de inserir
 * (`{{lead.*}}` iria literal para o cliente). O título é o caminho que o botão
 * antigo « Título do lead » inseria, e continua a um clique.
 *
 * As variáveis fechadas de CRM (`{{nome}}`, `{{telefone}}`…) não estão nesta
 * lista: quem as oferece é `SeletorDeVariavel`, lendo o catálogo.
 */
function atalhosDaAutomacao(settings: unknown, t: ReturnType<typeof useT>): AtalhoDeVariavel[] {
  return [
    { chave: "lead.title", rotulo: t("Lead title"), grupo: "campo-do-negocio" },
    ...camposDoFunil(settings as Parameters<typeof camposDoFunil>[0]).map((f) => ({
      chave: f.key,
      rotulo: f.label,
    })),
  ];
}

function SendWhatsappForm({
  config,
  onChange,
}: FormProps<{
  channel_session_id: string;
  template: string;
  media_url?: string | null;
  quando_ha_compromisso?: EscolhaNoEnvio;
}>) {
  const t = useT();
  const { data: sessions } = useChannelSessions();
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  // Uma regra pode ter mais de uma ação de WhatsApp: id fixo repetiria na página.
  const midiaId = React.useId();
  // Os campos cadastrados no funil (Configurações › Funis) viram botões: quem
  // monta a mensagem clica em "Serviço" em vez de adivinhar o nome interno. O
  // token é só a chave — `renderTemplate` a resolve em `lead.custom_fields`.
  const pipeline = useDefaultPipeline(true);
  const atalhos = atalhosDaAutomacao(pipeline.data?.pipeline.settings ?? null, t);

  const insertVar = (token: string) => {
    const el = textareaRef.current;
    const current = config.template;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + token + current.slice(end);
    onChange({ ...config, template: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label>{t("WhatsApp number")}</Label>
        <Select
          value={config.channel_session_id}
          onValueChange={(v) => onChange({ ...config, channel_session_id: v })}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("Choose the number")} />
          </SelectTrigger>
          <SelectContent>
            {(sessions ?? []).map((s) => (
              <SelectItem key={s.id} value={s.id} disabled={s.status !== "WORKING"}>
                {channelLabel(s) + (s.status !== "WORKING" ? t(" — disconnected") : "")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(sessions ?? []).some((s) => s.status !== "WORKING") ? (
          <p className="text-xs text-muted-foreground">
            {t("Disconnected numbers appear disabled — reconnect in Connections before using them.")}
          </p>
        ) : null}
      </div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <Label>{t("Message")}</Label>
          <SeletorDeVariavel fonte="automacao" onInserir={insertVar} extras={atalhos} />
        </div>
        <Textarea
          ref={textareaRef}
          rows={4}
          value={config.template}
          onChange={(e) => onChange({ ...config, template: e.target.value })}
          placeholder={t("Hi {{nome}}, how are you?")}
        />
        <PreviaComValores texto={config.template} fonte="automacao" />
        <p className="text-xs text-muted-foreground">
          {/* NÃO cravar "7h e 22h": a janela passou a vir dos ajustes DO NÚMERO
              (Conexões), no fuso da sua organização, e quem a mudou lá veria a
              tela continuar prometendo outro horário. Rótulo visível é contrato. */}
          {t("We respect the sending window and daily limit set for that number in Connections — outside the window, the message waits for the next one.")}
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor={midiaId}>{t("Image, video, audio or document (optional)")}</Label>
        <Input
          id={midiaId}
          type="url"
          value={config.media_url ?? ""}
          onChange={(e) => onChange({ ...config, media_url: e.target.value || null })}
          placeholder="https://…/oferta.pdf"
        />
        <p className="text-xs text-muted-foreground">
          {t("With an image, a video, an audio or a document, the message above becomes the file's caption (audio goes out as a voice message, without a caption — the text isn't sent with it). On an official number, outside the 24h window media doesn't go out — only an approved template.")}
        </p>
      </div>
      {/* #3813 — a escolha da agenda DESTE passo. */}
      <EscolhaQuandoHaCompromisso
        escolha={lerEscolhaNoEnvio(config)}
        onChange={(escolha) => onChange(configComEscolha(config, escolha))}
      />
    </div>
  );
}

/**
 * "Enviar e-mail" (#2726) — quem recebe, o assunto e o corpo.
 *
 * O corpo usa o MESMO jogo de variáveis da irmã de WhatsApp (`TEMPLATE_VARS`
 * + os campos do funil), porque quem montou a regra já escreveu aquela
 * mensagem e não deve recomeçar: `{{destino}}` resolve igual nos dois canais.
 *
 * #2642 (recorte do PR #2834) acrescentou duas coisas, e é aqui que elas
 * aparecem: o destinatário "membro da equipe" (o e-mail que antes morava no
 * `notify_team`) e o botão `{{resumo}}`, que insere o resumo automático do
 * negócio. O endereço da pessoa NÃO se digita: vem do acesso dela, e o vínculo
 * com a empresa é conferido no momento do envio — por isso o aviso embaixo do
 * campo.
 *
 * O que NÃO está aqui de propósito: transporte, credencial e remetente. O
 * envio sai pelo que já foi configurado em Admin › E-mail (SMTP ou Resend) —
 * e o aviso embaixo do corpo diz isso, porque sem ele a pessoa procura uma
 * chave nova que não existe e conclui que a ação não funciona.
 */
function SendEmailForm({
  config,
  onChange,
}: FormProps<{
  destinatario: "contato" | "dono_do_lead" | "membro_da_equipe" | "fixo";
  email_fixo: string;
  membro_id: string;
  assunto: string;
  corpo: string;
  formato: string;
}>) {
  const t = useT();
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const { data: membros } = useAssignableMembers(true);
  const pipeline = useDefaultPipeline(true);
  const atalhos: AtalhoDeVariavel[] = [
    ...atalhosDaAutomacao(pipeline.data?.pipeline.settings ?? null, t),
    // #2642 — a variável desta ação: o resumo do negócio montado no disparo
    // (só dado de forma fixa + atalho para a ficha; doc 176 A). Fica só no
    // e-mail de propósito: no WhatsApp da equipe o corpo É o resumo, sem
    // modelo. `{{resumo}}` entra no contexto em `send-email.ts` e o resolvedor
    // a lê de lá; não é variável de CRM, por isso não está no catálogo.
    { chave: "resumo", rotulo: t("Deal summary"), grupo: "acao" },
  ];

  const insertVar = (token: string) => {
    const el = textareaRef.current;
    const current = config.corpo;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + token + current.slice(end);
    onChange({ ...config, corpo: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>{t("Recipient")}</Label>
          <Select
            value={config.destinatario}
            onValueChange={(v) =>
              onChange({
                ...config,
                destinatario: v as "contato" | "dono_do_lead" | "membro_da_equipe" | "fixo",
              })
            }
          >
            <SelectTrigger>
              <SelectValue placeholder={t("Choose who receives")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="contato">{t("Contact's email")}</SelectItem>
              <SelectItem value="dono_do_lead">{t("Deal owner's email")}</SelectItem>
              <SelectItem value="membro_da_equipe">{t("A team member's email")}</SelectItem>
              <SelectItem value="fixo">{t("Fixed address")}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label>{t("Subject")}</Label>
          <Input
            value={config.assunto}
            onChange={(e) => onChange({ ...config, assunto: e.target.value })}
            placeholder={t("Your trip to {{destino}}")}
          />
        </div>
      </div>
      {config.destinatario === "fixo" ? (
        <div className="space-y-1">
          <Label>{t("Email address")}</Label>
          <Input
            value={config.email_fixo}
            onChange={(e) => onChange({ ...config, email_fixo: e.target.value })}
            placeholder="nome@empresa.com"
          />
          <p className="text-xs text-muted-foreground">
            {t("A fixed address receives every send from this rule.")}
          </p>
        </div>
      ) : null}
      {config.destinatario === "membro_da_equipe" ? (
        <div className="space-y-1">
          <Label>{t("Team member")}</Label>
          <Select
            value={config.membro_id}
            onValueChange={(v) => onChange({ ...config, membro_id: v })}
          >
            <SelectTrigger>
              <SelectValue placeholder={t("Choose who receives")} />
            </SelectTrigger>
            <SelectContent>
              {(membros ?? []).map((m) => (
                <SelectItem key={m.user_id} value={m.user_id}>
                  {rotuloDoMembro(m, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {t(
              "The person receives it at the email registered in their login, and their link to the company is checked at send time.",
            )}
          </p>
        </div>
      ) : null}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <Label>{t("Email body")}</Label>
          <SeletorDeVariavel fonte="automacao" onInserir={insertVar} extras={atalhos} />
        </div>
        <Textarea
          ref={textareaRef}
          rows={5}
          value={config.corpo}
          onChange={(e) => onChange({ ...config, corpo: e.target.value })}
          placeholder={t("Hi {{nome}}, how are you?")}
        />
        <PreviaComValores texto={config.corpo} fonte="automacao" />
      </div>
      <div className="space-y-1">
        <Label>{t("Body format")}</Label>
        <Select value={config.formato || "texto"} onValueChange={(v) => onChange({ ...config, formato: v })}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="texto">{t("Plain text")}</SelectItem>
            <SelectItem value="html">{t("Simple HTML")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "The WhatsApp variables work here: {{nome}}, {{primeiro_nome}}, {{lead.title}} and form fields like {{destino}}.",
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t('To avoid depending on the data, add fallback text: {{primeiro_nome|"student"}}.')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("To write a date in the customer's format, use {{campo|data}}.")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("To make the line disappear when the field is empty, wrap it: {{#campo}}label {{campo}}{{/campo}}.")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          "The Deal summary variable carries the rule name, the customer, the phone, the value, the score and a shortcut to the deal in the CRM (when the installation has a public address), and nothing that was said in the conversation with the customer. The rest of the body goes out as you write it, including the other variables.",
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("The send uses the email configured in Admin › Email (SMTP or Resend).")}
      </p>
    </div>
  );
}

/**
 * "Mensagem escrita pela IA" — o agente publicado lê o formulário e escreve.
 *
 * Três campos e uma ordem deliberada: QUEM escreve (o agente, que carrega o
 * tom e o conhecimento do negócio), POR ONDE sai (o número), e — o campo que
 * faz a diferença — O QUE FAZER com o que a pessoa preencheu.
 *
 * Esse terceiro campo é o mesmo desenho do "Instrução para a IA" de um passo de
 * follow-up. Sem ele o agente receberia um punhado de dados e nenhuma tarefa, e
 * escreveria o genérico que qualquer IA escreve. Os exemplos abaixo do campo
 * não são enfeite: eles mostram o NÍVEL de instrução que funciona, que é a
 * dúvida real de quem nunca escreveu prompt.
 */
function SendAiMessageForm({
  config,
  onChange,
}: FormProps<{
  agent_id: string;
  channel_session_id: string;
  instruction: string;
  quando_ha_compromisso?: EscolhaNoEnvio;
}>) {
  const t = useT();
  const { data: agentes } = useAgentsList();
  const { data: sessions } = useChannelSessions();
  const publicados = (agentes ?? []).filter((a) => Boolean(a.published_version_id));
  const semPublicado = (agentes ?? []).length > 0 && publicados.length === 0;

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label>{t("Which agent writes")}</Label>
        <Select
          value={config.agent_id}
          onValueChange={(v) => onChange({ ...config, agent_id: v })}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("Choose the agent")} />
          </SelectTrigger>
          <SelectContent>
            {(agentes ?? []).map((a) => (
              <SelectItem key={a.id} value={a.id} disabled={!a.published_version_id}>
                {a.name + (a.published_version_id ? "" : t(" — not published"))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {semPublicado
            ? t("No agent is published. Publish one in AI Agents to be able to use it here.")
            : t("It writes with the same tone and the same knowledge it uses in support.")}
        </p>
      </div>

      <div className="space-y-1">
        <Label>{t("WhatsApp number")}</Label>
        <Select
          value={config.channel_session_id}
          onValueChange={(v) => onChange({ ...config, channel_session_id: v })}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("Choose the number")} />
          </SelectTrigger>
          <SelectContent>
            {(sessions ?? []).map((s) => (
              <SelectItem key={s.id} value={s.id} disabled={s.status !== "WORKING"}>
                {channelLabel(s) + (s.status !== "WORKING" ? t(" — disconnected") : "")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1">
        <Label htmlFor="ai-instruction">{t("What the AI should do with the data")}</Label>
        <Textarea
          id="ai-instruction"
          rows={4}
          maxLength={1000}
          value={config.instruction}
          onChange={(e) => onChange({ ...config, instruction: e.target.value })}
          placeholder={t(
            "E.g.: Thank them for their interest, mentioning the segment they gave, show in one sentence how we solve the difficulty they described, and ask what the best time to talk is.",
          )}
        />
        <p className="text-xs text-muted-foreground">
          {t("The agent already knows this is the FIRST message, right after the person fills out the form, and it receives every field they answered. Here you say what to do with them — the more concrete, the better the message.")}
        </p>
      </div>

      {/* #3813 — a mesma escolha da irmã de WhatsApp, no config DESTE passo. */}
      <EscolhaQuandoHaCompromisso
        escolha={lerEscolhaNoEnvio(config)}
        onChange={(escolha) => onChange(configComEscolha(config, escolha))}
      />
    </div>
  );
}

/**
 * `add_tag` (#2498) — as tags, e AGORA o DESTINO delas.
 *
 * O destino é opcional na forma e no efeito: quem nunca mexeu continua sem
 * chave no config e gravando no card, que é o comportamento de sempre. Só quem
 * escolhe "Contato do lead" passa a gravar na caixa que o Inbox consulta — e
 * a tela diz o que acontece quando o lead não tem contato (a ação é ignorada,
 * nunca troca de destino sozinha).
 */
function AddTagForm({
  config,
  onChange,
  tirar = false,
}: FormProps<{ tags: string[]; destino?: "card" | "contato"; google_ads_fields?: CampoDeEtiquetaGoogleAds[] }> & {
  /** `remove_tag`: a mesma tela, com as frases de quem TIRA a etiqueta. */
  tirar?: boolean;
}) {
  const t = useT();
  const [text, setText] = React.useState(config.tags.join(", "));
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={tirar ? "remove-tag-tags" : "add-tag-tags"}>
          {tirar ? t("Tags to remove (comma-separated)") : t("Tags (comma-separated)")}
        </Label>
        <Input
          id={tirar ? "remove-tag-tags" : "add-tag-tags"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const tags = e.target.value
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean);
            // `...config` preserva o destino escolhido: escrever `{ tags }`
            // aqui apagaria a metade da tela que o operador acabou de preencher.
            onChange({ ...config, tags });
          }}
          placeholder={t("welcome, new-lead")}
        />
      </div>
      {!tirar && (
        <fieldset className="space-y-2 rounded-md border p-3">
          <legend className="px-1 text-sm font-medium">{t("Automatic Google Ads tags (optional)")}</legend>
          <p className="text-xs text-muted-foreground">
            {t("Choose the source data that become tags. It only applies to deals identified as Google Ads; missing fields are ignored.")}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {CAMPOS_DE_ETIQUETA_GOOGLE_ADS.map((campo) => {
              const selecionados = config.google_ads_fields ?? [];
              const marcado = selecionados.includes(campo);
              return (
                <label key={campo} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={marcado}
                    disabled={!marcado && config.tags.length + selecionados.length >= 10}
                    onChange={(event) => onChange({
                      ...config,
                      google_ads_fields: event.target.checked
                        ? [...selecionados, campo]
                        : selecionados.filter((selecionado) => selecionado !== campo),
                    })}
                  />
                  {t(ROTULOS_DE_ETIQUETA_GOOGLE_ADS[campo])}
                </label>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            {t("Up to ten tags in total, up to 60 characters each. The name includes the ID when available; long names use only the ID or are ignored.")}
          </p>
        </fieldset>
      )}
      <div className="space-y-1">
        <Label>{tirar ? t("Where to remove from") : t("Tag destination")}</Label>
        <Select
          value={config.destino ?? "card"}
          onValueChange={(v) => onChange({ ...config, destino: v as "card" | "contato" })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="card">{tirar ? t("From the card") : t("Card (current behavior)")}</SelectItem>
            <SelectItem value="contato">{tirar ? t("From the lead's contact") : t("Lead contact")}</SelectItem>
          </SelectContent>
        </Select>
        {config.destino === "contato" && (
          <p className="text-xs text-muted-foreground">
            {tirar
              ? t("Without a linked contact, no tag is removed.")
              : t("With no linked contact, the tag is not applied.")}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A fila do rodízio (#2041) — o editor de quem entra, em que ordem, e quem está
 * pausado. Ele mora em UM lugar porque a fila mora em dois: o modo `rodizio` e o
 * `fallback` do destino dinâmico (#3804) usam a MESMA fila e a mesma vez
 * (`fn_automation_rodizio_atribuir`); duplicar o editor faria a segunda cópia
 * envelhecer sozinha.
 */
function FilaDoRodizio({
  fila,
  members,
  carregandoMembros,
  onChange,
  doFallback = false,
}: {
  fila: FilaDaAtribuicao;
  members: AssignableMember[] | undefined;
  carregandoMembros: boolean;
  onChange: (fila: FilaDaAtribuicao) => void;
  /** No fallback do destino dinâmico (#3804) o título diz de qual fila se trata. */
  doFallback?: boolean;
}) {
  const t = useT();
  // Enquanto a lista de membros não chega, o nome é `null` (a tela mostra um
  // esqueleto): o começo do user_id que aparecia ali não diz nada a ninguém.
  const nomeDe = (userId: string) => {
    if (carregandoMembros) return null;
    const membro = members?.find((m) => m.user_id === userId);
    return membro ? rotuloDoMembro(membro, t) : rotuloDoMembro({ user_id: userId }, t);
  };
  const aoMudarFila = (nova: FilaDaAtribuicao) => onChange(nova);
  const trocar = (de: number, para: number) => {
    const nova = [...fila];
    const [pessoa] = nova.splice(de, 1);
    if (pessoa) nova.splice(para, 0, pessoa);
    aoMudarFila(nova);
  };
  const foraDaFila = (members ?? []).filter((m) => !fila.some((p) => p.user_id === m.user_id));

  return (
    <div className="space-y-2">
  <div className="space-y-1">
    <Label>{doFallback ? t("Fallback round-robin queue") : t("Rotation queue")}</Label>
    <p className="text-xs text-muted-foreground">
      {t("Each lead goes to the next person in the queue, in this order. Anyone paused is skipped without leaving the queue.")}
    </p>
    {fila.length === 0 ? (
      <p className="text-xs text-muted-foreground">{t("No one in the queue yet. Add at least one person.")}</p>
    ) : (
      <ol className="space-y-1" data-testid="fila-do-rodizio" aria-busy={carregandoMembros}>
        {fila.map((pessoa, i) => {
          const nomeCarregado = nomeDe(pessoa.user_id);
          const nome = nomeCarregado ?? String(i + 1);
          // Duas partes que QUEBRAM de linha quando a largura não cabe as
          // duas (celular): o nome nunca disputa espaço com os 4 botões de
          // 44px — a 360px ele ficava com 51px, e com 0px quando pausado.
          return (
            <li
              key={pessoa.user_id}
              className="flex flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md border px-2 py-1"
            >
              <div className="flex min-w-0 grow basis-48 items-center gap-1" data-testid="pessoa-da-fila">
                <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>
                {nomeCarregado === null ? (
                  <Skeleton aria-hidden className="h-4 w-24 max-w-full" />
                ) : (
                  <span
                    className={`min-w-0 flex-1 truncate text-sm ${pessoa.pausado ? "text-muted-foreground line-through" : ""}`}
                  >
                    {nomeCarregado}
                  </span>
                )}
                {pessoa.pausado ? (
                  <span className="shrink-0 text-xs text-muted-foreground">{t("paused")}</span>
                ) : null}
              </div>
              <div className="ml-auto flex shrink-0 items-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`${t("Move up in the queue")}: ${nome}`}
                  disabled={i === 0}
                  onClick={() => trocar(i, i - 1)}
                >
                  <CaretUp size={16} aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`${t("Move down in the queue")}: ${nome}`}
                  disabled={i === fila.length - 1}
                  onClick={() => trocar(i, i + 1)}
                >
                  <CaretDown size={16} aria-hidden />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`${pessoa.pausado ? t("Back to the rotation") : t("Pause in the rotation")}: ${nome}`}
                  onClick={() => aoMudarFila(fila.map((p, k) => (k === i ? { ...p, pausado: !p.pausado } : p)))}
                >
                  {pessoa.pausado ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`${t("Remove from the queue")}: ${nome}`}
                  onClick={() => aoMudarFila(fila.filter((_, k) => k !== i))}
                >
                  <X size={16} aria-hidden />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
    )}
  </div>
  {foraDaFila.length > 0 ? (
    <div className="space-y-1">
      <Label>{t("Add to the queue")}</Label>
      <Select value="" onValueChange={(v) => aoMudarFila([...fila, { user_id: v, pausado: false }])}>
        <SelectTrigger>
          <SelectValue placeholder={t("Choose who joins the rotation")} />
        </SelectTrigger>
        <SelectContent>
          {foraDaFila.map((m) => (
            <SelectItem key={m.user_id} value={m.user_id}>
              {rotuloDoMembro(m, t)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  ) : null}
    </div>
  );
}

/**
 * As caixas da #3514 — a passagem SDR → Closer. OPT-IN, e o texto diz o que NÃO
 * muda quando a caixa está desligada: quem já tem automação no ar não pode passar
 * a mover conversa por causa de uma tela nova. As mesmas caixas valem para os
 * destinos dinâmicos (#3804): lá a pessoa é resolvida no disparo, mas a passagem
 * do cliente e das conversas é a mesma decisão do operador.
 */
function OpcoesDePassagem({
  config,
  onChange,
}: {
  config: { contato?: boolean; conversas?: boolean };
  onChange: (patch: { contato?: boolean; conversas?: boolean }) => void;
}) {
  const t = useT();
  return (
    <>
        {/* #3514 — a passagem SDR → Closer. OPT-IN, e o texto diz o que NÃO
            muda quando a caixa está desligada: quem já tem automação no ar não
            pode passar a mover conversa por causa de uma tela nova. */}
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="atribuir-passar-contato">{t("Also hand over the contact (portfolio)")}</Label>
            <p className="text-xs text-muted-foreground">
              {t(
                "The customer now belongs to this agent, in place of the current owner, and takes along the open conversations that were with the previous owner or without an owner (those the AI is handling stay with the AI). When off, the customer and the conversations stay as they are.",
              )}
            </p>
          </div>
          <Switch
            id="atribuir-passar-contato"
            checked={config.contato === true}
            onCheckedChange={(v) => onChange({ ...config, contato: v ? true : undefined })}
          />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="atribuir-passar-conversas">{t("Also hand over the contact's open conversations")}</Label>
            <p className="text-xs text-muted-foreground">
              {t(
                "Open conversations currently with anyone else go to this agent, as with the Transfer button. This option doesn't touch closed conversations or conversations without an owner.",
              )}
            </p>
          </div>
          <Switch
            id="atribuir-passar-conversas"
            checked={config.conversas === true}
            onCheckedChange={(v) => onChange({ ...config, conversas: v ? true : undefined })}
          />
        </div>
    </>
  );
}

/** De qual pessoa a regra parte ao trocar de modo — a que já estava escolhida. */
function pessoaDaConfig(config: ConfigDoAtribuir): string {
  if (config.modo === "rodizio") return config.fila[0]?.user_id ?? "";
  if (config.modo === "destino") {
    return config.fallback.modo === "fixo" ? config.fallback.user_id : (config.fallback.fila[0]?.user_id ?? "");
  }
  return config.user_id;
}

/**
 * Troca o modo levando junto quem já estava escolhido: mudar de "pessoa fixa"
 * para "rodízio" (ou para o fallback do destino) não pode obrigar o operador a
 * escolher a pessoa de novo. As caixas da #3514 seguem com ele.
 */
function trocarModo(modo: ModoDaAtribuicao, config: ConfigDoAtribuir, onChange: (c: ConfigDoAtribuir) => void) {
  const pessoa = pessoaDaConfig(config);
  // Nem toda forma do union tem as caixas da #3514 (o rodízio puro não tem).
  const caixas = config as { contato?: boolean; conversas?: boolean };
  const passagem = {
    ...(caixas.contato === true ? { contato: true } : {}),
    ...(caixas.conversas === true ? { conversas: true } : {}),
  };
  if (modo === "rodizio") {
    onChange({ modo: "rodizio", fila: pessoa ? [{ user_id: pessoa, pausado: false }] : [] });
    return;
  }
  if (modo === "destino") {
    onChange({
      modo: "destino",
      // A ordem é a da tentativa, não a do clique: o responsável do negócio
      // primeiro, a carteira do contato depois.
      destinos: [...DESTINOS_DO_ATRIBUIR],
      fallback: { modo: "fixo", user_id: pessoa },
      ...passagem,
    });
    return;
  }
  onChange({ user_id: pessoa, ...passagem });
}

/**
 * O destino dinâmico (#3804): "responsável do negócio" e "dono da carteira do
 * contato", na ordem em que são tentados, e um fallback OBRIGATÓRIO.
 *
 * O fallback não é enfeite de formulário: sem ele, a regra que não acha ninguém
 * simplesmente não atribui e o negócio fica sem dono em silêncio — o defeito que
 * a issue existe para eliminar. Por isso ele nunca fica vazio na tela: nasce com
 * a pessoa que já estava escolhida e o rodízio com a fila de antes.
 */
function DestinoForm({ config, onChange }: { config: ConfigDoDestino; onChange: (c: ConfigDoAtribuir) => void }) {
  const t = useT();
  const { data: members, isLoading: carregandoMembros } = useAssignableMembers(true);

  // Objetos do fallback sempre com o TIPO do fallback: `{ ...config, fallback }`
  // com o literal solto alargava `modo` para `string` e o onChange recusava.
  const trocarFallback = (modoDoFallback: "fixo" | "rodizio") => {
    const pessoa = pessoaDaConfig(config);
    const fallback: ConfigDoDestino["fallback"] =
      modoDoFallback === "rodizio"
        ? { modo: "rodizio", fila: pessoa ? [{ user_id: pessoa, pausado: false }] : [] }
        : { modo: "fixo", user_id: pessoa };
    onChange({ ...config, fallback });
  };

  const alternar = (destino: (typeof DESTINOS_DO_ATRIBUIR)[number]) => {
    const ligado = config.destinos.includes(destino);
    // Pelo menos um destino: desligar o último deixaria a regra sem o que tentar,
    // e o schema da API recusa `destinos` vazio.
    if (ligado && config.destinos.length === 1) return;
    const proximos = ligado ? config.destinos.filter((d) => d !== destino) : [...config.destinos, destino];
    onChange({ ...config, destinos: DESTINOS_DO_ATRIBUIR.filter((d) => proximos.includes(d)) });
  };

  return (
    <div className="space-y-2">
      <ModoDoAtribuir modo="destino" onChange={(modo) => trocarModo(modo, config, onChange)} />
      <div className="space-y-1">
        <Label>{t("Destinations, in the order they're tried")}</Label>
        <p className="text-xs text-muted-foreground">
          {t(
            "Who receives it is what the deal already has: the deal owner and, if there isn't one, the customer's portfolio owner. A single rule for the whole team — after-sales for whoever sold it.",
          )}
        </p>
        <ul className="space-y-1" data-testid="destinos-do-atribuir">
          {DESTINOS_DO_ATRIBUIR.map((destino, i) => (
            <li
              key={destino}
              className="flex items-center justify-between gap-3 rounded-md border p-3"
              data-testid="destino-do-atribuir"
            >
              <div className="space-y-0.5">
                <Label htmlFor={`atribuir-destino-${destino}`}>
                  {i + 1}. {destino === "responsavel_do_negocio" ? t("Deal owner") : t("Contact's portfolio owner")}
                </Label>
                <p className="text-xs text-muted-foreground">
                  {destino === "responsavel_do_negocio"
                    ? t("Who has the deal today — in after-sales, who sold it.")
                    : t("Who looks after the customer, even when the deal is with someone else.")}
                </p>
              </div>
              <Switch
                id={`atribuir-destino-${destino}`}
                checked={config.destinos.includes(destino)}
                disabled={config.destinos.includes(destino) && config.destinos.length === 1}
                onCheckedChange={() => alternar(destino)}
              />
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          {t(
            "Anyone who can't receive (left the team or is read-only) is skipped, and the rule moves on to the next. Activity shows which destination decided.",
          )}
        </p>
      </div>
      <div className="space-y-1">
        <Label>{t("If no destination works, assign to")}</Label>
        <p className="text-xs text-muted-foreground">
          {t("The fallback is required: it's what keeps the rule from not assigning and leaving the deal without an owner silently.")}
        </p>
        <Select
          value={config.fallback.modo}
          onValueChange={(v) => trocarFallback(v === "rodizio" ? "rodizio" : "fixo")}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fixo">{t("A fixed person")}</SelectItem>
            <SelectItem value="rodizio">{t("In rotation among these people")}</SelectItem>
          </SelectContent>
        </Select>
        {config.fallback.modo === "fixo" ? (
          <Select
            value={config.fallback.user_id}
            onValueChange={(v) => {
              const fallback: ConfigDoDestino["fallback"] = { modo: "fixo", user_id: v };
              onChange({ ...config, fallback });
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={t("Choose the agent")} />
            </SelectTrigger>
            <SelectContent>
              {(members ?? []).map((m) => (
                <SelectItem key={m.user_id} value={m.user_id}>
                  {rotuloDoMembro(m, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <FilaDoRodizio
            fila={config.fallback.fila}
            members={members}
            carregandoMembros={carregandoMembros}
            doFallback
            onChange={(fila) => {
              const fallback: ConfigDoDestino["fallback"] = { modo: "rodizio", fila };
              onChange({ ...config, fallback });
            }}
          />
        )}
      </div>
      <OpcoesDePassagem
        config={config}
        onChange={(patch) => onChange({ ...config, ...patch })}
      />
    </div>
  );
}

function AssignOwnerForm({ config, onChange }: FormProps<ConfigDoAtribuir>) {
  const t = useT();
  const { data: members, isLoading: carregandoMembros } = useAssignableMembers(true);

  if (config.modo === "destino") {
    return <DestinoForm config={config} onChange={onChange} />;
  }

  if (config.modo === "rodizio") {
    return (
      <div className="space-y-2">
        <ModoDoAtribuir modo="rodizio" onChange={(modo) => trocarModo(modo, config, onChange)} />
        <FilaDoRodizio
          fila={config.fila}
          members={members}
          carregandoMembros={carregandoMembros}
          onChange={(fila) => onChange({ modo: "rodizio", fila })}
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <ModoDoAtribuir modo="fixo" onChange={(modo) => trocarModo(modo, config, onChange)} />
      <div className="space-y-1">
        <Label>{t("Agent")}</Label>
        <Select value={config.user_id} onValueChange={(v) => onChange({ ...config, user_id: v })}>
          <SelectTrigger>
            <SelectValue placeholder={t("Choose the agent")} />
          </SelectTrigger>
          <SelectContent>
            {(members ?? []).map((m) => (
              <SelectItem key={m.user_id} value={m.user_id}>
                {rotuloDoMembro(m, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <OpcoesDePassagem config={config} onChange={(patch) => onChange({ ...config, ...patch })} />
    </div>
  );
}

/** A escolha entre pessoa fixa, rodízio e destino dinâmico. Trocar leva junto quem já estava escolhido. */
function ModoDoAtribuir({ modo, onChange }: { modo: ModoDaAtribuicao; onChange: (novo: ModoDaAtribuicao) => void }) {
  const t = useT();
  return (
    <div className="space-y-1">
      <Label>{t("How to assign")}</Label>
      <Select value={modo} onValueChange={(v) => v !== modo && onChange(v as ModoDaAtribuicao)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="fixo">{t("One fixed agent")}</SelectItem>
          <SelectItem value="rodizio">{t("In rotation among these people")}</SelectItem>
          <SelectItem value="destino">{t("Deal owner or portfolio owner")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * `create_task` (#1540) — o formulário do lembrete que NÃO vira mensagem.
 *
 * Atribuição nominal (`dono_do_lead`) é o padrão e continua sendo a opção que o
 * operador mantém quando o dono do negócio muda; quem quiser fixar uma pessoa
 * escolhe na lista dos atendentes ativos (mesma lista do `assign_owner`).
 */
function CreateTaskForm({
  config,
  onChange,
}: FormProps<{
  titulo: string;
  vence_em_dias: number;
  atribuir_a: "dono_do_lead" | { usuario_id: string };
  prioridade: string;
}>) {
  const t = useT();
  const { data: members } = useAssignableMembers(true);
  const atribuido =
    typeof config.atribuir_a === "object" ? config.atribuir_a.usuario_id : "dono_do_lead";
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="space-y-1 sm:col-span-2">
        <Label>{t("Task title")}</Label>
        <Input
          value={config.titulo}
          onChange={(e) => onChange({ ...config, titulo: e.target.value })}
          placeholder={t("Call {{contact.name}} about {{lead.title}}")}
        />
      </div>
      <div className="space-y-1">
        <Label>{t("Due in (days)")}</Label>
        <Input
          type="number"
          min={0}
          max={365}
          value={config.vence_em_dias}
          onChange={(e) => onChange({ ...config, vence_em_dias: Number(e.target.value) })}
        />
      </div>
      <div className="space-y-1">
        <Label>{t("Priority")}</Label>
        <Select value={config.prioridade} onValueChange={(v) => onChange({ ...config, prioridade: v })}>
          <SelectTrigger>
            <SelectValue placeholder={t("Priority")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="low">{t("Low")}</SelectItem>
            <SelectItem value="medium">{t("Medium")}</SelectItem>
            <SelectItem value="high">{t("High")}</SelectItem>
            <SelectItem value="urgent">{t("Urgent")}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label>{t("Assign to")}</Label>
        <Select
          value={atribuido}
          onValueChange={(v) =>
            onChange({ ...config, atribuir_a: v === "dono_do_lead" ? "dono_do_lead" : { usuario_id: v } })
          }
        >
          <SelectTrigger>
            <SelectValue placeholder={t("Deal owner")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="dono_do_lead">{t("Deal owner")}</SelectItem>
            {(members ?? []).map((m) => (
              <SelectItem key={m.user_id} value={m.user_id}>
                {rotuloDoMembro(m, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

function CallWebhookForm({
  config,
  onChange,
}: FormProps<{ url: string; secret?: string; secret_enc?: string; include_owner?: boolean }>) {
  const t = useT();
  // O segredo é write-only: o servidor guarda cifrado (secret_enc) e nunca
  // devolve o valor. Digitar aqui envia `secret` novo; deixar em branco
  // preserva o secret_enc existente no round-trip do editor.
  const hasStoredSecret = Boolean(config.secret_enc) && !config.secret;
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label>{t("Address (URL)")}</Label>
        <Input
          type="url"
          value={config.url}
          onChange={(e) => onChange({ ...config, url: e.target.value })}
          placeholder="https://meusistema.com/webhook"
        />
      </div>
      <div className="space-y-1">
        <Label>{t("Secret (optional)")}</Label>
        <Input
          type="password"
          value={config.secret ?? ""}
          onChange={(e) => {
            const next = e.target.value;
            // Digitou algo novo → substitui; limpou → remove o guardado também.
            const { secret_enc: _enc, ...rest } = config;
            onChange(next ? { ...rest, secret: next } : { ...rest, secret: undefined });
          }}
          placeholder={hasStoredSecret ? t("•••••••• (set — type to change)") : t("a password of your own")}
        />
        <p className="text-xs text-muted-foreground">
          {hasStoredSecret
            ? t("There's already a secret stored securely. Typing here replaces it; clearing removes it.")
            : t("If you fill this in, we'll send a signature so the other system can confirm it was us.")}
        </p>
        {/* O guia de quem recebe (#1529). Pelo CAMINHO, em texto, e não link:
            numa instalação de marca própria um link para o repositório de
            origem apareceria para o cliente do revendedor — mesmo precedente
            do UpdatePanel, que aponta o CHANGELOG pelo nome do arquivo. */}
        <p className="text-xs text-muted-foreground">
          {t("How the other system checks the signature and recognizes resends: integration guide at docs/integracao/webhooks-de-saida.md, in the project's documentation.")}
        </p>
      </div>
      {/* Opt-in do responsável (#1612) — DESLIGADO é o padrão, e a frase diz o
          que muda no corpo: quem lê esta tela é justamente quem vai receber o
          POST. "Incluir" aqui é a mesma palavra do schema (`include_owner`),
          para o rótulo e o campo não parecerem coisas diferentes. */}
      <div className="flex items-center justify-between gap-3 rounded-md border p-3">
        <div className="space-y-0.5">
          <Label>{t("Include the assignee in the body")}</Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "Default: the notice doesn't say who's attending. Turn this on only if the other system needs the team member's name.",
            )}
          </p>
        </div>
        <Switch
          checked={config.include_owner === true}
          onCheckedChange={(v) => onChange({ ...config, include_owner: v ? true : undefined })}
        />
      </div>
    </div>
  );
}

/**
 * `start_message_flow` (#2647) — o seletor ganhou a SUPERFÍCIE do fluxo.
 *
 * O padrão é follow-up, que é o que toda regra já gravada aponta: mesma lista,
 * mesma rota e MESMO caminho de inscrição de antes. Escolher atendimento troca
 * a lista pela dos roteiros publicados (`?surface=atendimento`) e, na hora de
 * executar, a ação passa por `iniciarFluxoDeAtendimento` — a entrada da
 * palavra-gatilho e do roteador.
 *
 * Trocar de superfície LIMPA o fluxo escolhido: um id de follow-up não é um
 * roteiro, e a regra não pode ficar gravada apontando para o outro lado.
 */
function StartMessageFlowForm({
  config,
  onChange,
}: FormProps<{ flow_pointer_id: string; surface?: "followup" | "atendimento"; replace_live_flow?: boolean }>) {
  const t = useT();
  const superficie: "followup" | "atendimento" =
    config.surface === "atendimento" ? "atendimento" : "followup";
  const ehRoteiro = superficie === "atendimento";
  // O módulo é opcional por instalação (mesmo padrão do QueueTab): desligado, a
  // opção some — salvo numa regra que já a grava, para não esconder o que está salvo.
  const { activeOrg } = useAuth();
  const roteirosLigados = activeOrg?.modulos_ligados?.includes("fluxos_atendimento") === true;
  const { data, isLoading } = useQuery({
    // Mesma chave do hook de Follow-ups (com o recorte no fim, como ele faz):
    // a lista de follow-up continua a de sempre, e a dos roteiros fica separada.
    queryKey: ehRoteiro
      ? [...followupFlowsListQueryKey, "atendimento"]
      : followupFlowsListQueryKey,
    queryFn: async () => {
      const res = await apiClient.get<{ data: FollowupFlowPointerRow[] }>(
        ehRoteiro
          ? "/api/v1/ai/followup-flows?surface=atendimento"
          : "/api/v1/ai/followup-flows",
      );
      return res.data;
    },
  });
  const active = (data ?? []).filter((f) => f.status === "active");

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label>{t("Flow type")}</Label>
        <Select
          value={superficie}
          onValueChange={(v) =>
            onChange({
              flow_pointer_id: "",
              surface: v === "atendimento" ? "atendimento" : "followup",
            })
          }
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="followup">{t("Follow-up")}</SelectItem>
            {roteirosLigados || ehRoteiro ? (
              <SelectItem value="atendimento">{t("Support")}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>{ehRoteiro ? t("Support flow") : t("Follow-up flow")}</Label>
        <Select
          value={config.flow_pointer_id}
          onValueChange={(v) => onChange({ ...config, flow_pointer_id: v })}
          disabled={isLoading}
        >
          <SelectTrigger>
            <SelectValue placeholder={t("Choose a published flow")} />
          </SelectTrigger>
          <SelectContent>
            {active.map((f) => (
              <SelectItem key={f.id} value={f.id}>
                {f.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {!isLoading && active.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {ehRoteiro
              ? t(
                  "No active support flow. Publish one under Support flows to use it here.",
                )
              : t("No active flow. Publish a follow-up in Follow-ups to use it here.")}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("Only published and active flows are included.")}
          </p>
        )}
        {/* O roteiro não EMPURRA mensagem ao ser aberto: ele vale no próximo
            turno da conversa. Dizer isso aqui é o que evita quem liga a regra
            e espera sair uma mensagem na hora. */}
        {ehRoteiro ? (
          <p className="text-xs text-muted-foreground">
            {t(
              "The support script runs inside the chat: the automation opens it and the first question goes out when the customer replies.",
            )}
          </p>
        ) : null}
        {/* Trocar de fluxo só existe no follow-up: o roteiro de atendimento tem a
            própria regra de um por contato. Um contato só anda em UM follow-up
            por vez; desligado, a regra perde para o fluxo que chegou antes — e
            quem acabou de pedir pode ficar sem a confirmação porque já estava
            num fluxo de remarketing. */}
        {!ehRoteiro ? (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-md border p-3">
            <div className="space-y-0.5">
              <Label>{t("Remove the contact from another flow")}</Label>
              <p className="text-xs text-muted-foreground">
                {t(
                  "If the contact is already in another flow, they leave it and enter this one. A flow paused by a person isn't swapped.",
                )}
              </p>
            </div>
            <Switch
              checked={config.replace_live_flow === true}
              onCheckedChange={(v) => onChange({ ...config, replace_live_flow: v ? true : undefined })}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * `apply_task_plan` (#1752) — o seletor dos planos CADASTRADOS.
 *
 * A lista vem da MESMA rota que a tela Tarefas › Planos grava
 * (`settings/task-plans`), e é o motor quem a filtra: o que aparece aqui é
 * exatamente o que `lib/tarefas/plano.ts` aplicaria. Um `plano_id` escrito à
 * mão (regra criada pela API) morreria como `plano_nao_encontrado` em cada
 * disparo — o seletor existe para que isso só aconteça se o plano for apagado
 * DEPOIS de a regra estar pronta.
 */
function ApplyTaskPlanForm({ config, onChange }: FormProps<{ plano_id: string }>) {
  const t = useT();
  const { data, isLoading } = useQuery({
    queryKey: ["settings", "task-plans"],
    queryFn: async () =>
      (
        await apiClient.get<{ data: { planos: PlanoDeTarefas[] } }>(
          "/api/v1/settings/task-plans",
        )
      ).data,
  });
  const planos = data?.planos ?? [];

  return (
    <div className="space-y-1">
      <Label>{t("Task plan")}</Label>
      <Select
        value={config.plano_id}
        onValueChange={(v) => onChange({ plano_id: v })}
        disabled={isLoading}
      >
        <SelectTrigger>
          <SelectValue placeholder={t("Choose a registered plan")} />
        </SelectTrigger>
        <SelectContent>
          {planos.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.nome}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {/* Carregando não diz nada: a frase abaixo só é verdade quando a lista
          JÁ chegou, e um aviso de "nenhum plano" durante o carregamento ensina
          o operador a desistir antes de a resposta chegar. */}
      {isLoading ? null : planos.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("No plans registered yet. Create one in Tasks › Plans.")}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t(
            "Each application creates the plan tasks in order and never duplicates — the application mark is the proof.",
          )}
        </p>
      )}
    </div>
  );
}

/**
 * `set_lead_date_field` (#3727) — a data do comparecimento vai para um campo de
 * DATA do negócio, e quem conta os dias é o gatilho de data do funil (#989).
 *
 * As duas escolhas são as MESMAS do `trigger_config` daquele gatilho — funil e
 * chave do campo —, e a lista de campos é a `camposDeDataDoNegocio`, nunca
 * `camposDoFunil`: campo de data do CONTATO mora em `contacts.custom_fields` e a
 * varredura só lê o negócio, então oferecê-lo aqui gravaria num lugar que
 * ninguém consulta (a recusa do servidor diria o mesmo, depois do save).
 *
 * A frase de baixo é o que o operador precisa saber e o formulário não pode
 * dizer sozinho: o PRAZO não mora aqui. Quem escreve N é a regra de data, com N
 * NEGATIVO para "depois" — e é isso que faz um único campo servir à manutenção
 * de 4 meses e à de 6.
 */
function SetLeadDateFieldForm({
  config,
  onChange,
}: FormProps<{ pipeline_id: string; campo: string }>) {
  const t = useT();
  const { data: pipelinesRes, isLoading } = usePipelines();
  const pipelines = pipelinesRes?.data ?? [];
  const funil = pipelines.find((p) => p.id === config.pipeline_id) ?? null;
  const campos = camposDeDataDoNegocio(funil?.settings ?? null);

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="space-y-1">
        <Label>{t("Pipeline")}</Label>
        <Select
          value={config.pipeline_id}
          onValueChange={(v) => onChange({ pipeline_id: v, campo: "" })}
          disabled={isLoading}
        >
          <SelectTrigger aria-label={t("Pipeline")}>
            <SelectValue placeholder={t("Choose the pipeline")} />
          </SelectTrigger>
          <SelectContent>
            {pipelines.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1">
        <Label>{t("Date field")}</Label>
        <Select
          value={config.campo}
          onValueChange={(v) => onChange({ ...config, campo: v })}
          disabled={!config.pipeline_id}
        >
          <SelectTrigger aria-label={t("Date field")}>
            <SelectValue
              placeholder={config.pipeline_id ? t("Choose the field") : t("Choose the pipeline first")}
            />
          </SelectTrigger>
          <SelectContent>
            {campos.map((campo) => (
              <SelectItem key={campo.key} value={campo.key}>
                {campo.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2">
        {t(
          "Saves the appointment date in this field. The rule “When N days remain until a pipeline date” counts the days, with a negative N to act after the appointment.",
        )}
      </p>
      {config.pipeline_id && campos.length === 0 ? (
        <p role="alert" className="text-xs text-destructive sm:col-span-2">
          {t("This pipeline has no deal date field. Create one in the pipeline settings to use this action.")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * `notify_team` (#2642) — o formulário do aviso que NUNCA vai para o lead.
 *
 * Depois do recorte do PR #2834 não há escolha nenhuma aqui: o resumo vai para
 * o WhatsApp que o ADMIN cadastrou em Avisos, e o corpo é montado no disparo
 * só com dado de forma fixa e o atalho para a ficha. O formulário NÃO
 * oferece destino colado, pessoa nem texto — um campo de texto seria um
 * template, que é exatamente o defeito do aviso de caso que esta ação fecha, e
 * "quem recebe" virou pergunta sem resposta útil (o destino é o da empresa).
 *
 * O e-mail para uma pessoa da equipe mora no `send_email`, no destinatário
 * "E-mail de uma pessoa da equipe".
 */
function NotifyTeamForm() {
  const t = useT();
  return (
    <div className="space-y-1">
      <Label>{t("Team WhatsApp")}</Label>
      <p className="text-xs text-muted-foreground">
        {t("It goes to the WhatsApp number registered under Alerts.")}{" "}
        {t(
          "The summary carries the rule name, the customer, the phone, the value, the score and a shortcut to the deal in the CRM (when the installation has a public address). What was said in the conversation with the customer is not in the message.",
        )}
      </p>
    </div>
  );
}

/**
 * `define_sector` (#3881) — a regra classifica a conversa num SETOR.
 *
 * A lista vem de `/api/v1/attendants/sectors` (o mesmo leitor da aba Equipe:
 * uma pergunta, um dono). Módulo `setores` desligado ⇒ a rota responde 404 e a
 * tela diz isso, em vez de oferecer uma escolha que não existe na instalação.
 *
 * A caixa de sobrescrita nasce DESMARCADA e o texto diz o que ela faz: sem ela,
 * a regra só classifica conversa sem setor ou conversa que a própria automação
 * classificou. É a precedência do trabalho manual, dita na tela de quem monta a
 * regra — não escondida no executor.
 */
function DefineSectorForm({
  config,
  onChange,
}: FormProps<{ sector_id: string; sobrescrever_setor_manual?: boolean }>) {
  const t = useT();
  const setores = useSectors();
  const lista = setores.data?.data ?? [];

  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label>{t("Conversation department")}</Label>
        {setores.isError ? (
          <p className="text-xs text-muted-foreground">
            {t("Support departments aren't available in this installation.")}
          </p>
        ) : (
          <Select
            value={config.sector_id || undefined}
            onValueChange={(v) => onChange({ ...config, sector_id: v })}
          >
            <SelectTrigger>
              <SelectValue placeholder={t("Choose the department")} />
            </SelectTrigger>
            <SelectContent>
              {lista.map((setor) => (
                <SelectItem key={setor.id} value={setor.id}>
                  {setor.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <p className="text-xs text-muted-foreground">
          {t(
            "The conversation starts being distributed to whoever serves this department. If it already has an owner, it stays with them.",
          )}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <Label>{t("Override the department chosen by a person")}</Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "When off, the rule only classifies conversations without a department or that it classified itself before.",
            )}
          </p>
        </div>
        <Switch
          checked={config.sobrescrever_setor_manual === true}
          onCheckedChange={(v) =>
            onChange({ ...config, sobrescrever_setor_manual: v ? true : undefined })
          }
        />
      </div>
    </div>
  );
}

export function ActionConfigForm({
  action,
  onChange,
}: {
  action: ActionItem;
  onChange: (next: ActionItem) => void;
}) {
  switch (action.type) {
    case "create_or_move_lead":
      return (
        <CreateOrMoveLeadForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "send_whatsapp_message":
      return (
        <SendWhatsappForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "send_email":
      return (
        <SendEmailForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "send_ai_message":
      return (
        <SendAiMessageForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "add_tag":
      return (
        <AddTagForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "remove_tag":
      return (
        <AddTagForm
          tirar
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "assign_owner":
      return (
        <AssignOwnerForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "call_webhook":
      return (
        <CallWebhookForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "start_message_flow":
      return (
        <StartMessageFlowForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "create_task":
      return (
        <CreateTaskForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "apply_task_plan":
      return (
        <ApplyTaskPlanForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "set_lead_date_field":
      return (
        <SetLeadDateFieldForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
    case "notify_team":
      return <NotifyTeamForm />;
    case "define_sector":
      return (
        <DefineSectorForm
          config={action.config}
          onChange={(config) => onChange({ type: action.type, config })}
        />
      );
  }
}
