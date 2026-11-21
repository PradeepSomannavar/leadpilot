"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useT } from "@/hooks/i18n/useT";
import { ArrowRight, ChatCircle } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/**
 * A ação "Abrir conversa" — a porta que faltava para o lead sem conversa
 * (issue #1993:
 */
interface Props {
  contactId?: string | null;
  phone?: string | null;
  /** `card` = linha compacta do funil; `dossie` = bloco do painel do lead. */
  variante?: "card" | "dossie";
}

/**
 * Há ALVO para abrir: contato ou telefone. Exportado porque quem renderiza decide
 * se este componente MONTA — e montar sem alvo gastaria um router e um query …
 */
export function temAlvoParaAbrir(contactId?: string | null, phone?: string | null): boolean {
  return Boolean(contactId) || Boolean(phone?.trim());
}

export function AbrirConversaDoLead({ contactId, phone, variante = "card" }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [abrindo, setAbrindo] = useState(false);

  const telefone = phone?.trim() ?? "";
  // Rede de segurança: quem monta (ConversaSlot, ConversaNoDossie) já checou
  // com `temAlvoParaAbrir`;
  const temAlvo = temAlvoParaAbrir(contactId, phone);
  // Sem telefone nenhum a rota não tem o que abrir — e a spec da #1993 pede
  // que o clique NÃO vá ao servidor nesse caso, e que o motivo apareça.
  const podeAbrir = telefone.length > 0;
  const semTelefone = t(
    "No phone on the contact: add a phone to open the conversation.",
  );

  if (!temAlvo) return null;

  async function abrir() {
    if (!podeAbrir || abrindo) return;
    setAbrindo(true);
    try {
      const res = await fetch("/api/v1/conversations/open-with-contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contact_id: contactId || undefined,
          phone_number: telefone,
        }),
      });
      const json = (await res.json()) as {
        data?: { conversation_id: string };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.conversation_id) {
        throw new Error(json.error?.message ?? t("Couldn't open the conversation."));
      }
      // O quadro é a fonte do card E do dossiê: sem invalidar, a linha continuaria
      // oferecendo "Abrir conversa" sobre uma conversa que acabou de nascer.
      await qc.invalidateQueries({ queryKey: ["board"] });
      router.push(`/app/inbox?id=${json.data.conversation_id}`);
    } catch (err) {
      toast.error(err instanceof Error ? t(err.message) : t("Couldn't open the conversation."));
    } finally {
      setAbrindo(false);
    }
  }

  if (variante === "dossie") {
    return (
      <button
        type="button"
        onClick={() => void abrir()}
        disabled={!podeAbrir || abrindo}
        aria-busy={abrindo}
        title={podeAbrir ? t("Open conversation in Inbox") : semTelefone}
        className="group mt-3 flex w-full items-center gap-2.5 rounded-md border border-border bg-muted/40 px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-muted disabled:cursor-not-allowed disabled:opacity-70"
      >
        <ChatCircle size={16} weight="regular" className="shrink-0 text-text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-medium text-text">
            {abrindo
              ? t("Opening…")
              : podeAbrir
                ? t("Open conversation in Inbox")
                : t("Open conversation")}
          </span>
          {!podeAbrir && (
            <span className="block text-[11px] text-text-muted">{semTelefone}</span>
          )}
        </span>
        {podeAbrir && !abrindo && (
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
      // O card inteiro é arrastável e clicável (abre o dossiê): sem parar a
      // propagação, abrir a conversa também abriria o dossiê por baixo.
      onClick={(e) => {
        e.stopPropagation();
        void abrir();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      disabled={!podeAbrir || abrindo}
      aria-busy={abrindo}
      title={podeAbrir ? t("Open conversation in Inbox") : semTelefone}
      className={cn(
        "group/conversa mt-1 flex w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-[11px]",
        "transition-colors",
        podeAbrir
          ? "text-text-muted hover:bg-muted hover:text-foreground"
          : "cursor-not-allowed text-text-muted opacity-80",
        abrindo && "cursor-wait",
      )}
    >
      <ChatCircle size={12} weight="regular" className="shrink-0" aria-hidden />
      <span>{abrindo ? t("Opening…") : t("Open conversation")}</span>
      {!podeAbrir && (
        // O motivo visível: `title` some para quem não tem mouse, e o leitor de
        // tela não anuncia botão desabilitado.
        <span className="ml-auto shrink-0 text-text-muted">{t("no phone")}</span>
      )}
    </button>
  );
}
