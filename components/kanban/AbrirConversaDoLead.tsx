"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { ArrowRight, ChatCircle } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Props {
  contactId?: string | null;
  phone?: string | null;
  variante?: "card" | "dossie";
}

export function temAlvoParaAbrir(contactId?: string | null, phone?: string | null): boolean {
  return Boolean(contactId) || Boolean(phone?.trim());
}

export function AbrirConversaDoLead({ contactId, phone, variante: variant = "card" }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [opening, setOpening] = useState(false);

  const phoneLocal = phone?.trim() ?? "";
  // Rede de segurança: quem monta (ConversaSlot, ConversaNoDossie) já checou
  // com `temAlvoParaAbrir`;
  const hasTarget = temAlvoParaAbrir(contactId, phone);
  const canOpen = phoneLocal.length > 0;
  const withoutPhone = t(
    "No phone on the contact: add a phone to open the conversation.",
  );

  if (!hasTarget) return null;

  async function open() {
    if (!canOpen || opening) return;
    setOpening(true);
    try {
      const res = await fetch("/api/v1/conversations/open-with-contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contact_id: contactId || undefined,
          phone_number: phoneLocal,
        }),
      });
      const json = (await res.json()) as {
        data?: { conversation_id: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.conversation_id) {
        throw new Error(json.error?.message ?? t("Couldn't open the conversation."));
      }
      await qc.invalidateQueries({ queryKey: ["board"] });
      router.push(`/app/inbox?id=${json.data.conversation_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Couldn't open the conversation."));
    } finally {
      setOpening(false);
    }
  }

  if (variant === "dossie") {
    return (
      <button
        type="button"
        onClick={() => void open()}
        disabled={!canOpen || opening}
        aria-busy={opening}
        title={canOpen ? t("Open conversation in Inbox") : withoutPhone}
        className="group mt-3 flex w-full items-center gap-2.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-70"
      >
        <ChatCircle size={16} weight="regular" className="shrink-0 text-text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-text">
            {opening
              ? t("Opening…")
              : canOpen
                ? t("Open conversation in Inbox")
                : t("Open conversation")}
          </span>
          {!canOpen && (
            <span className="block text-[11px] text-text-muted">{withoutPhone}</span>
          )}
        </span>
        {canOpen && !opening && (
          <ArrowRight
            size={14}
            weight="regular"
            className="shrink-0 text-text-muted transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void open();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      disabled={!canOpen || opening}
      aria-busy={opening}
      title={canOpen ? t("Open conversation in Inbox") : withoutPhone}
      className={cn(
        "group/conversa mt-1 flex w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-[11px]",
        "transition-colors",
        canOpen
          ? "text-text-muted hover:bg-muted hover:text-foreground"
          : "cursor-not-allowed text-text-muted opacity-80",
        opening && "cursor-wait",
      )}
    >
      <ChatCircle size={12} weight="regular" className="shrink-0" aria-hidden />
      <span>{opening ? t("Opening…") : t("Open conversation")}</span>
      {!canOpen && (
        <span className="ml-auto shrink-0 text-text-muted">{t("no phone")}</span>
      )}
    </button>
  );
}
