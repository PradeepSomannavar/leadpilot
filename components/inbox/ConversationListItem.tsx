"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import { formatDistanceToNowStrict } from "date-fns";
import { useT } from "@/hooks/i18n/useT";
import { Check, Robot, Sparkle } from "@/lib/ui/icons";
import { ChannelLogo } from "@/components/inbox/ChannelLogo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { TagChip } from "@/components/tags/TagChip";
import { OwnerBadge } from "@/components/kanban/OwnerBadge";
import {
  conversationControl,
  conversationWait,
  waitLabel,
  CONTROL_LABEL,
  CLOSED_STATUSES,
} from "@/lib/inbox/command-of-the-conversation";
import { cn } from "@/lib/utils";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import { labelForTeam } from "@/lib/contacts/contact-label";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { conversationChannelLabel } from "@/lib/channels/state";
import { shortTime as relativeTime } from "@/lib/i18n/time-short";

interface Props {
  conversation: ConversationWithContact;
  isSelected: boolean;
  onSelect: (id: string) => void;
  queuePosition?: number;
  mostrarCanal?: boolean;
  mostrarAtendente?: boolean;
  mostrarAutomatico?: boolean;
  automaticoDaOrg?: boolean;
  selecionado?: boolean;
  onAlternarSelecao?: (id: string) => void;
  onAlternarExemplo?: (id: string, enabled: boolean) => void;
  mencionado?: boolean;
}

const COLOR_OF_COMMAND: Record<string, string> = {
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


function waitingLabel(
  conversation: ConversationWithContact,
  t: (text: string) => string = (textLocal) => textLocal, locale: Locale,
): string {
  return waitLabel(conversationWait(conversation), new Date(), t, locale);
}

export function ConversationListItem({
  conversation,
  isSelected,
  onSelect,
  queuePosition,
  mostrarCanal: showChannel,
  mostrarAtendente: showAttendant,
  mostrarAutomatico: showAutomatic = true,
  automaticoDaOrg: automaticOfOrg,
  selecionado: selected = false,
  onAlternarSelecao: onToggleSelection,
  onAlternarExemplo: onToggleExample,
  mencionado: mentioned = false,
}: Props) {
  const localeOfData = useDateLocale();
  const t = useT();
  const c = conversation.contacts ?? null;
  const displayName = labelForTeam(c, t);
  const phoneFallback = c?.phone_number ? phoneForDisplay(c.phone_number) : "??";
  const tags = c?.tags ?? [];
  const visibleTags = tags.slice(0, 2);
  const overflow = tags.length - visibleTags.length;
  const hiddenTags = tags.slice(2);
  const preview = conversation.last_message_preview?.trim() || t("No messages");
  const truncated = preview.length > 60 ? `${preview.slice(0, 60)}…` : preview;
  const inQueue = queuePosition !== undefined;
  const timeOfOrder = inQueue
    ? conversationWait(conversation)
    : conversation.last_message_at;
  const time = relativeTime(timeOfOrder, localeOfData);
  const unread = conversation.unread_count_for_assignee ?? 0;


  const { comando: command } = conversationControl({
    status: conversation.status,
    assigned_to_user_id: conversation.assigned_to_user_id,
    assigned_to_user_name: conversation.assigned_to_user_name ?? null,
    assignee_kind: conversation.assignee_kind ?? null,
    bot_silenced_until: conversation.bot_silenced_until ?? null,
    last_handoff_reason: conversation.last_handoff_reason ?? null,
    force_human: c?.force_human ?? null,
    is_blocked: c?.is_blocked ?? null,
    is_group: conversation.is_group ?? false,
    automaticoDaOrg: automaticOfOrg,
    automaticoDaConversa: conversation.automatico_da_conversa ?? undefined,
  });
  const isAi = command.quem === "automatico";
  const dot = COLOR_OF_COMMAND[command.quem] ?? COLOR_OF_COMMAND.ninguem;
  const labelOfCommand = t(
    CLOSED_STATUSES.has(conversation.status)
      ? CONTROL_LABEL.encerrada
      : (CONTROL_LABEL[command.quem] ?? CONTROL_LABEL.ninguem),
  );

  const channelLocal = conversation.channel_sessions ?? null;
  const labelChannel = conversationChannelLabel(channelLocal, t);

  const exampleMarked = Boolean(conversation.usable_for_rag);
  const labelExample = exampleMarked
    ? t("Stop using as an example")
    : t("Use as an example for the AI");

  const hasBadges =
    visibleTags.length > 0 ||
    exampleMarked ||
    (showAttendant && command.quem === "humano") ||
    (showChannel && labelChannel != null) ||
    Boolean(c?.is_blocked) ||
    Boolean(c?.is_anonymized);

  return (
    <div
      className={cn(
        "relative flex w-full items-start border-b border-border/50",
        selected && "bg-surface-elevated",
      )}
    >
      {onToggleSelection && (
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={t("Select conversation")}
          title={t("Select conversation")}
          data-testid={`selecao-em-lote-${conversation.id}`}
          onClick={() => onToggleSelection(conversation.id)}
          className={cn(
            "mt-3 ml-2 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border transition-colors",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent",
            selected
              ? "border-accent bg-accent text-accent-foreground"
              : "border-muted-foreground bg-background hover:bg-surface-elevated",
          )}
        >
          {selected && <Check size={12} weight="bold" aria-hidden />}
        </button>
      )}
      <button
        type="button"
        data-conversation-id={conversation.id}
        onClick={() => onSelect(conversation.id)}
        className={cn(
          "group relative flex min-w-0 flex-1 items-start gap-3 px-3.5 py-3 text-left transition-colors hover:bg-surface-elevated/70",
          "focus-visible:outline-hidden focus-visible:bg-surface-elevated",
          isSelected &&
            (selected
              ? "hover:bg-transparent focus-visible:bg-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              : "bg-surface-elevated hover:bg-surface-elevated"),
        )}
        aria-current={isSelected ? "true" : undefined}
      >
      {isSelected && (
        <span className="absolute inset-y-1.5 left-0 w-[2.5px] rounded-r-full bg-text" aria-hidden />
      )}
      <div className="relative shrink-0">
        <Avatar className="h-9 w-9 ring-1 ring-border">
          {c?.avatar_storage_path && !c?.is_anonymized ? (
            <AvatarImage
              src={`/api/v1/contacts/${c.id}/avatar`}
              alt=""
              className="object-cover"
            />
          ) : null}
          <AvatarFallback className="bg-surface-elevated font-mono text-[11px] font-semibold text-text">
            {initials(displayName, phoneFallback)}
          </AvatarFallback>
        </Avatar>
        <span
          className={cn(
            "absolute -bottom-0.5 -left-0.5 h-3 w-3 rounded-full border-2 border-background",
            dot,
          )}
          role="img"
          aria-label={labelOfCommand}
          title={labelOfCommand}
        />
        <ChannelLogo channel={channelLocal} size={16} className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-background ring-2 ring-background" />
      </div>

      <div className="min-w-0 flex-1">
        {inQueue && (
          <div className="mb-1 flex items-center gap-1.5">
            <span
              className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-soft px-1 text-[10px] font-medium tabular-nums text-accent"
              aria-label={`${t("Position")} ${queuePosition} ${t("in the queue")}`}
            >
              {queuePosition}º
            </span>
            <span className="text-[11px] text-text-muted">
              {waitingLabel(conversation, t, localeOfData)}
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
            {conversation.is_group && (
              <Badge variant="secondary" className="h-4 shrink-0 px-1.5 text-[10px]">
                {t("Group")}
              </Badge>
            )}
            {mentioned && (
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
            className="shrink-0 font-mono text-[11px] tabular-nums text-text-subtle"
            title={inQueue ? t("How long the client has been waiting for a reply") : undefined}
          >
            {time}
          </span>
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p
            className={cn(
              "min-w-0 truncate text-[13px]",
              unread > 0 || isSelected ? "text-text" : "text-text-muted",
            )}
          >
            {isAi && showAutomatic ? (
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

        {hasBadges && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {exampleMarked && (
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
              <TagChip key={t} tag={t} className="h-4 px-1.5 text-[10px]" />
            ))}
            {overflow > 0 && (
              <span className="text-[10px] text-text-muted" title={hiddenTags.join(", ")}>+{overflow}</span>
            )}
            {showAttendant && command.quem === "humano" && (
              <OwnerBadge ownerKind="user" ownerName={command.nome ?? t("Agent")} compacto />
            )}
            {showChannel && labelChannel && (
              <Badge
                variant="outline"
                className="h-4 min-w-0 max-w-[9rem] gap-1 truncate px-1.5 text-[10px] font-normal text-text-muted"
                title={`${t("Came in through")} ${labelChannel}`}
              >
                <span className="truncate">{labelChannel}</span>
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
      {onToggleExample && (
        <button
          type="button"
          data-testid={`exemplo-ia-${conversation.id}`}
          aria-pressed={exampleMarked}
          aria-label={labelExample}
          title={labelExample}
          onClick={() => onToggleExample(conversation.id, !exampleMarked)}
          className={cn(
            "mr-1 mt-2.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-sm transition-colors",
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent",
            exampleMarked
              ? "text-accent hover:bg-accent-soft"
              : "text-text-muted hover:bg-surface-elevated hover:text-text",
          )}
        >
          <Sparkle size={14} weight={exampleMarked ? "fill" : "regular"} aria-hidden />
        </button>
      )}
    </div>
  );
}
