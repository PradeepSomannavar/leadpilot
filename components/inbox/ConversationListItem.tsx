"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import { formatDistanceToNowStrict } from "date-fns";
import { useT } from "@/hooks/i18n/useT";
import { Check, Robot, Sparkle } from "@/lib/ui/icons";
import { ChannelLogo } from "@/components/inbox/ChannelLogo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { OwnerBadge } from "@/components/kanban/OwnerBadge";
import {
  comandoDaConversa,
  esperaDaConversa,
  rotuloDaEspera,
  ROTULO_DO_COMANDO,
  STATUS_ENCERRADOS,
} from "@/lib/inbox/comando-da-conversa";
import { cn } from "@/lib/utils";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { rotuloParaAEquipe } from "@/lib/contacts/rotulo-do-contato";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { rotuloDoCanalDaConversa } from "@/lib/channels/estado";
/**
 * A régua do "quando" mora em `lib/i18n/hora-curta.ts` desde que o card do funil
 * precisou da MESMA resposta para a última mensagem do negócio.
 */
import { horaCurta as relativeTime } from "@/lib/i18n/hora-curta";

interface Props {
  conversation: ConversationWithContact;
  isSelected: boolean;
  onSelect: (id: string) => void;
  /** Posição 1-based na fila (G5-03). Presente só na visão Fila. */
  queuePosition?: number;
  /** Mostrar POR ONDE a conversa entrou. */
  mostrarCanal?: boolean;
  /** Mostrar QUEM está no comando de cada conversa. */
  mostrarAtendente?: boolean;
  /**
   * Mostrar o ícone de robô na prévia da mensagem, quando quem manda é o
   * automático. Mesma regra dos dois badges acima: só quando DISCRIMINA.
   */
  mostrarAutomatico?: boolean;
  /** A org tem atendimento automático de pé? Vem por PROP e não por hook: */
  automaticoDaOrg?: boolean;
  /**
   * Marca esta linha no lote (#2484, F1). Presente só quando a seleção
   * múltipla está ligada — sem ela a caixa não aparece, e a lista continua …
   */
  selecionado?: boolean;
  /** Liga o modo de seleção: com esta prop a linha ganha a caixa de marcação. */
  onAlternarSelecao?: (id: string) => void;
  /**
   * Marca (ou desmarca) ESTA conversa como exemplo para o agente aprender
   * (#3006). Presente = a linha monta o controle;
   */
  onAlternarExemplo?: (id: string, enabled: boolean) => void;
  /**
   * Esta conversa tem uma menção PENDENTE para quem está olhando a lista
   * (#2372).
   */
  mencionado?: boolean;
}

/** A COR SAI DE QUEM MANDA, NÃO DO STATUS. */
const COR_DO_COMANDO: Record<string, string> = {
  humano: "bg-blue-500",
  automatico: "bg-purple-500",
  aguardando: "bg-amber-500",
  ninguem: "bg-muted-foreground/60",
  encerrada: "bg-muted-foreground/30",
};

function initials(name: string | null | undefined, fallback: string): string {
  const v = (name ?? "").trim();
  if (!v) return fallback.slice(0, 2).toUpperCase();
  const parts = v.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback.slice(0, 2).toUpperCase();
  if (parts.length === 1) return (parts[0] ?? "").slice(0, 2).toUpperCase();
  const first = parts[0]?.[0] ?? "";
  const last = parts[parts.length - 1]?.[0] ?? "";
  return (first + last).toUpperCase();
}


/** "Aguardando há 5 min" — desde quando o cliente ESPERA. */
function waitingLabel(
  conversation: ConversationWithContact,
  t: (texto: string) => string = (texto) => texto, locale: Locale,
): string {
  // O texto mora em `rotuloDaEspera`, ao lado da régua (`esperaDaConversa`):
  return rotuloDaEspera(esperaDaConversa(conversation), new Date(), t, locale);
}

export function ConversationListItem({
  conversation,
  isSelected,
  onSelect,
  queuePosition,
  mostrarCanal,
  mostrarAtendente,
  mostrarAutomatico = true,
  automaticoDaOrg,
  selecionado = false,
  onAlternarSelecao,
  onAlternarExemplo,
  mencionado = false,
}: Props) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const c = conversation.contacts ?? null;
  const displayName = rotuloParaAEquipe(c, t);
  const phoneFallback = c?.phone_number ? phoneForDisplay(c.phone_number) : "??";
  const tags = c?.tags ?? [];
  const visibleTags = tags.slice(0, 2);
  const overflow = tags.length - visibleTags.length;
  const hiddenTags = tags.slice(2);
  const preview = conversation.last_message_preview?.trim() || t("No messages");
  const truncated = preview.length > 60 ? `${preview.slice(0, 60)}…` : preview;
  const naFila = queuePosition !== undefined;
  /** A HORA DO CANTO RESPONDE À MESMA PERGUNTA QUE ORDENA A LISTA. */
  const horaDaOrdem = naFila
    ? esperaDaConversa(conversation)
    : conversation.last_message_at;
  const time = relativeTime(horaDaOrdem, localeDaData);
  const unread = conversation.unread_count_for_assignee ?? 0;


  /** Quem manda, pela MESMA regra do cabeçalho. */
  const { comando } = comandoDaConversa({
    status: conversation.status,
    assigned_to_user_id: conversation.assigned_to_user_id,
    assigned_to_user_name: conversation.assigned_to_user_name ?? null,
    assignee_kind: conversation.assignee_kind ?? null,
    bot_silenced_until: conversation.bot_silenced_until ?? null,
    last_handoff_reason: conversation.last_handoff_reason ?? null,
    force_human: c?.force_human ?? null,
    is_blocked: c?.is_blocked ?? null,
    is_group: conversation.is_group ?? false,
    automaticoDaOrg,
    // O fato por NÚMERO (#4012) vem no próprio registro — nada de uma consulta
    // por linha. Ausente em cache antigo, e aí a regra cai no org-wide.
    automaticoDaConversa: conversation.automatico_da_conversa ?? undefined,
  });
  const isAi = comando.quem === "automatico";
  const dot = COR_DO_COMANDO[comando.quem] ?? COR_DO_COMANDO.ninguem;
  // A cor sozinha não se explica: quem não decorou a tabela perguntava o que
  // cada bolinha queria dizer.
  const rotuloDoComando = t(
    STATUS_ENCERRADOS.has(conversation.status)
      ? ROTULO_DO_COMANDO.encerrada
      : (ROTULO_DO_COMANDO[comando.quem] ?? ROTULO_DO_COMANDO.ninguem),
  );

  // QUEM MANDA ESTA CONVERSA — o número DA EMPRESA por onde ela chegou, não o
  // do cliente.
  const canal = conversation.channel_sessions ?? null;
  const rotuloCanal = rotuloDoCanalDaConversa(canal, t);

  /** A CONVERSA MARCADA COMO EXEMPLO PARA O AGENTE (#3006). */
  const exemploMarcado = Boolean(conversation.usable_for_rag);
  const rotuloExemplo = exemploMarcado
    ? t("Stop using as an example")
    : t("Use as an example for the AI");

  const temSelos =
    visibleTags.length > 0 ||
    exemploMarcado ||
    (mostrarAtendente && comando.quem === "humano") ||
    (mostrarCanal && rotuloCanal != null) ||
    Boolean(c?.is_blocked) ||
    Boolean(c?.is_anonymized);

  return (
    <div
      className={cn(
        "relative flex w-full items-start border-b border-border/70",
        selecionado && "bg-accent-soft",
      )}
    >
      {/*
        A CAIXA DE SELEÇÃO (#2484, F1) — fora do botão da linha, de propósito:
        controle interativo dentro de `<button>` é HTML inválido, e o clique na
        caixa NÃO pode abrir a conversa. Marcar e abrir são gestos diferentes.
      */}
      {onAlternarSelecao && (
        <button
          type="button"
          role="checkbox"
          aria-checked={selecionado}
          aria-label={t("Select conversation")}
          title={t("Select conversation")}
          data-testid={`selecao-em-lote-${conversation.id}`}
          onClick={() => onAlternarSelecao(conversation.id)}
          className={cn(
            "mt-3 ml-2 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border transition-colors",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent",
            selecionado
              ? "border-accent bg-accent text-accent-foreground"
              : "border-muted-foreground bg-background hover:bg-surface-elevated",
          )}
        >
          {selecionado && <Check size={12} weight="bold" aria-hidden />}
        </button>
      )}
      <button
        type="button"
        data-conversation-id={conversation.id}
        onClick={() => onSelect(conversation.id)}
        className={cn(
          "group relative flex min-w-0 flex-1 items-start gap-3 px-3 py-2.5 text-left transition-colors hover:bg-surface-elevated",
          "focus-visible:outline-hidden focus-visible:bg-surface-elevated",
          // `accent-soft`, e não um degrau fixo da rampa: os degraus têm o MESMO
          // hex nos dois temas, e o `accent-50` (quase branco) no escuro deixava o …
          isSelected &&
            (selecionado
              ? "hover:bg-transparent focus-visible:bg-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              : "bg-accent-soft hover:bg-accent-soft"),
        )}
        aria-current={isSelected ? "true" : undefined}
      >
      {isSelected && (
        <span className="absolute inset-y-0 left-0 w-0.5 bg-accent" aria-hidden />
      )}
      <div className="relative shrink-0">
        <Avatar className="h-10 w-10">
          {/* Só monta a <img> quando existe arquivo: sem isso o browser pediria
              a rota para TODO contato da lista e levaria 404 em cada um sem
              foto — que é a maioria. O AvatarFallback do Radix já cobre o caso
              de a imagem não carregar, então as iniciais nunca somem. */}
          {c?.avatar_storage_path && !c?.is_anonymized ? (
            <AvatarImage
              src={`/api/v1/contacts/${c.id}/avatar`}
              alt=""
              className="object-cover"
            />
          ) : null}
          <AvatarFallback className="bg-surface-elevated text-xs font-medium text-text-muted">
            {initials(displayName, phoneFallback)}
          </AvatarFallback>
        </Avatar>
        <span
          className={cn(
            "absolute -bottom-0.5 -left-0.5 h-3 w-3 rounded-full border-2 border-background",
            dot,
          )}
          role="img"
          aria-label={rotuloDoComando}
          title={rotuloDoComando}
        />
        <ChannelLogo channel={canal} size={16} className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-background ring-2 ring-background" />
      </div>

      <div className="min-w-0 flex-1">
        {naFila && (
          <div className="mb-1 flex items-center gap-1.5">
            <span
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-soft px-1 text-[10px] font-medium tabular-nums text-accent"
              aria-label={`${t("Position")} ${queuePosition} ${t("in the queue")}`}
            >
              {queuePosition}º
            </span>
            <span className="text-[11px] text-text-muted">
              {waitingLabel(conversation, t, localeDaData)}
            </span>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "truncate text-sm",
                unread > 0 ? "font-semibold text-text" : "font-medium text-text",
                c?.is_anonymized && "font-normal italic text-text-muted",
              )}
            >
              {displayName}
            </span>
            {/*
              A ETIQUETA "GRUPO", ao lado do nome.
              `conversations.is_group` já chega no SELECT do handler (schema
              original) — sem este selo, a lista não distingue um grupo de uma
              conversa individual até abrir a conversa e ver vários remetentes
              na mesma linha do tempo (ver `MessageBubble`, que mostra QUEM
              mandou cada mensagem dentro do grupo).
            */}
            {conversation.is_group && (
              <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                {t("Group")}
              </Badge>
            )}
            {/*
              O SELO "MENCIONADO" (#2372), ao lado do nome.

              O sino e o push dizem que houve menção; a lista precisa dizer ONDE,
              e a hora do canto não ajuda. Fica antes das etiquetas porque não é
              classificação do contato — é um recado pendente para QUEM ESTÁ
              OLHANDO, e some no clique que abre a conversa (`ConversationList`).
              `default` já usa fundo `accent-soft` + texto `accent`: o par que o
              selo de exemplo usa no escuro e no claro.
            */}
            {mencionado && (
              <Badge
                variant="default"
                data-testid="selo-mencionado"
                title={t("You were mentioned")}
                className="h-4 shrink-0 gap-1 px-1.5 text-[10px] font-normal"
              >
                {t("Mentioned")}
              </Badge>
            )}
          </span>
          <span
            className="shrink-0 text-[11px] tabular-nums text-text-muted"
            // O mesmo lugar da tela mostra duas coisas diferentes conforme a aba:
            title={naFila ? t("How long the client has been waiting for a reply") : undefined}
          >
            {time}
          </span>
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p
            className={cn(
              "min-w-0 truncate text-[13px]",
              // Na aberta, `text-text`: `text-muted` sobre o `accent-soft` do
              // escuro dá 4,2:1, abaixo do AA (medido em selecionada-legivel-no-escuro.test).
              unread > 0 || isSelected ? "text-text" : "text-text-muted",
            )}
          >
            {isAi && mostrarAutomatico ? (
              <Robot size={12} weight="duotone" className="mr-1 inline align-[-2px]" aria-hidden />
            ) : null}
            {truncated}
          </p>
          {unread > 0 && (
            <span className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[10px] font-semibold tabular-nums text-accent-foreground">
              {unread}
            </span>
          )}
        </div>

        {temSelos && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {/* O SELO DO EXEMPLO vem ANTES das etiquetas de propósito: a faixa
                mostra no máximo 2 etiquetas e as que sobram viram "+N". Um
                estado que decide se a conversa entra na base de conhecimento
                do agente não pode ser o primeiro a ser cortado. */}
            {exemploMarcado && (
              <Badge
                variant="outline"
                data-testid="selo-exemplo-ia"
                className="h-4 gap-1 px-1.5 text-[10px] font-normal text-accent"
              >
                <Sparkle size={10} weight="fill" aria-hidden />
                {t("AI example")}
              </Badge>
            )}
            {visibleTags.map((t) => (
              <ChipDeEtiqueta key={t} tag={t} className="h-4 px-1.5 text-[10px]" />
            ))}
            {overflow > 0 && (
              <span className="text-[10px] text-text-muted" title={hiddenTags.join(", ")}>+{overflow}</span>
            )}
            {mostrarAtendente && comando.quem === "humano" && (
              <OwnerBadge ownerKind="user" ownerName={comando.nome ?? t("Agent")} compacto />
            )}
            {/* #2383: `min-w-0` + `max-w` + `truncate` — o mesmo tratamento do
                badge do cabeçalho. Uma linha de badges é `flex-wrap`, então um
                nome de canal comprido ESTOURARIA a faixa para fora da coluna da
                lista (critério de aceite: layout utilizável com nomes maiores).
                O `title` devolve o texto inteiro para quem passa o mouse. */}
            {mostrarCanal && rotuloCanal && (
              <Badge
                variant="outline"
                className="h-4 min-w-0 max-w-[9rem] gap-1 truncate px-1.5 text-[10px] font-normal text-text-muted"
                title={`${t("Came in through")} ${rotuloCanal}`}
              >
                <span className="truncate">{rotuloCanal}</span>
              </Badge>
            )}
            {c?.is_blocked && (
              <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                {t("Blocked")}
              </Badge>
            )}
            {c?.is_anonymized && (
              <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                {t("Anonymized")}
              </Badge>
            )}
          </div>
        )}
      </div>
      </button>
      {/*
        O CONTROLE DE "EXEMPLO PARA A IA" (#3006) fica FORA do botão da linha,
        como a caixa de seleção logo acima e pelo mesmo motivo: controle
        interativo dentro de `<button>` é HTML inválido, e marcar não pode abrir
        a conversa. O gesto de marcar é separado do gesto de abrir.

        Fica sempre visível, e não só no hover: o defeito que esta issue
        conserta é justamente um recurso que ninguém achava. Um ícone que só
        aparece sob o cursor continuaria escondido no celular, onde não há
        hover — e o alvo de toque é maior do que o desenho sugere.

        Desmarcado usa `text-text-muted`, não `text-text-subtle`: é componente
        gráfico e precisa de 3:1 contra o fundo da linha. Medido na prova de
        tela, subtle dava 2,81:1 no escuro (#605e54 sobre #161510). Muted, no
        pior fundo de cada tema (linha selecionada, `bg-accent-soft`): 5,74:1 no
        claro (#5d594f sobre #e4ebe0) e 4,23:1 no escuro (#8e8b7f sobre #272b20).
      */}
      {onAlternarExemplo && (
        <button
          type="button"
          data-testid={`exemplo-ia-${conversation.id}`}
          aria-pressed={exemploMarcado}
          aria-label={rotuloExemplo}
          title={rotuloExemplo}
          onClick={() => onAlternarExemplo(conversation.id, !exemploMarcado)}
          className={cn(
            "mr-1 mt-2.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm transition-colors",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent",
            exemploMarcado
              ? "text-accent hover:bg-accent-soft"
              : "text-text-muted hover:bg-surface-elevated hover:text-text",
          )}
        >
          <Sparkle size={14} weight={exemploMarcado ? "fill" : "regular"} aria-hidden />
        </button>
      )}
    </div>
  );
}
