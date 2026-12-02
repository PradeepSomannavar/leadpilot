"use client";
import Link from "next/link";
import type { MouseEvent } from "react";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { dataEHoraCompletas, horaCurta } from "@/lib/i18n/hora-curta";
import { ChatCircle } from "@/lib/ui/icons";
import type { Lead } from "@/lib/types/leads";
import { cn } from "@/lib/utils";
import { AbrirConversaDoLead, temAlvoParaAbrir } from "./AbrirConversaDoLead";

export function ConversaSlot({
  conversa: conversation,
  contactId,
  phone,
}: {
  conversa: Lead["conversa"];
  contactId?: string | null;
  phone?: string | null;
}) {
  const t = useT();
  const locale = useLocaleDeData();
  if (conversation === undefined) return null;
  if (conversation === null) {
    return temAlvoParaAbrir(contactId, phone) ? (
      <AbrirConversaDoLead contactId={contactId} phone={phone} />
    ) : null;
  }

  const preview = conversation.preview?.trim();
  const hasNotReadItems = conversation.unread > 0;
  const timeLocal = horaCurta(conversation.last_message_at, locale);
  const timeComplete = dataEHoraCompletas(conversation.last_message_at, locale);

  return (
    <Link
      href={`/app/inbox?id=${conversation.id}`}
      onClick={(e: MouseEvent) => e.stopPropagation()}
      onPointerDown={(e: MouseEvent) => e.stopPropagation()}
      className={cn(
        "group/conversa mt-1 flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px]",
        "text-text-muted transition-colors hover:bg-muted hover:text-foreground",
      )}
      title={t("Open this conversation in Inbox")}
    >
      <ChatCircle size={12} weight="regular" className="shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {preview || <span className="italic">{t("conversation with no messages")}</span>}
      </span>
      {(timeLocal || hasNotReadItems) && (
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {timeLocal && (
            <time
              dateTime={conversation.last_message_at ?? undefined}
              title={timeComplete || undefined}
              data-hora-da-mensagem={timeLocal}
              className="whitespace-nowrap tabular-nums text-[10px]"
            >
              {timeLocal}
            </time>
          )}
          {hasNotReadItems && (
            <span
              className="rounded-full bg-primary px-1.5 text-[10px] font-medium text-primary-foreground tabular-nums"
              aria-label={`${conversation.unread} ${t("unread")}`}
            >
              {conversation.unread}
            </span>
          )}
        </span>
      )}
    </Link>
  );
}
