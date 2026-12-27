"use client";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { ArrowRight, ChatCircle } from "@/lib/ui/icons";
import type { Contact } from "@/lib/types/contacts";
import { OpenLeadConversation, hasTargetToOpen } from "./OpenLeadConversation";

export function DossierConversation({
  conversa: conversation,
  contactId,
  phone,
}: {
  conversa: Contact["conversa"] | null | undefined;
  contactId?: string | null;
  phone?: string | null;
}) {
  const t = useT();
  if (conversation === undefined) return null;
  if (conversation === null) {
    return hasTargetToOpen(contactId, phone) ? (
      <OpenLeadConversation contactId={contactId} phone={phone} variante="dossie" />
    ) : null;
  }

  const preview = conversation.preview?.trim();

  return (
    <Link
      href={`/app/inbox?id=${conversation.id}`}
      className="group mt-3 flex items-center gap-2.5 rounded-md border border-border bg-muted/40 px-3 py-2 transition-colors hover:border-primary/40 hover:bg-muted"
    >
      <ChatCircle size={16} weight="regular" className="shrink-0 text-text-muted" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-text">{t("Open conversation in Inbox")}</span>
        {preview && (
          <span className="block truncate text-[11px] text-text-muted">{preview}</span>
        )}
      </span>
      {conversation.unread > 0 && (
        <span
          className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground tabular-nums"
          aria-label={`${conversation.unread} ${t("unread")}`}
        >
          {conversation.unread}
        </span>
      )}
      <ArrowRight
        size={14}
        weight="regular"
        className="shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5"
        aria-hidden
      />
    </Link>
  );
}
