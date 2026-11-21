"use client";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { ArrowRight, ChatCircle } from "@/lib/ui/icons";
import type { Contact } from "@/lib/types/contacts";
import { AbrirConversaDoLead, temAlvoParaAbrir } from "./AbrirConversaDoLead";

/** A porta para a conversa, dentro do dossiê. */
export function ConversaNoDossie({
  conversa,
  contactId,
  phone,
}: {
  conversa: Contact["conversa"] | null | undefined;
  contactId?: string | null;
  phone?: string | null;
}) {
  const t = useT();
  if (conversa === undefined) return null;
  if (conversa === null) {
    // Mesma guarda do card, antes de montar: sem contato e sem telefone o bloco
    // continua sumindo (regra de sempre), em vez de desenhar um botão mudo.
    return temAlvoParaAbrir(contactId, phone) ? (
      <AbrirConversaDoLead contactId={contactId} phone={phone} variante="dossie" />
    ) : null;
  }

  const preview = conversa.preview?.trim();

  return (
    <Link
      href={`/app/inbox?id=${conversa.id}`}
      className="group mt-3 flex items-center gap-2.5 rounded-md border border-border bg-muted/40 px-3 py-2 transition-colors hover:border-primary/40 hover:bg-muted"
    >
      <ChatCircle size={16} weight="regular" className="shrink-0 text-text-muted" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-medium text-text">{t("Open conversation in Inbox")}</span>
        {preview && (
          // A última mensagem responde "vale a pena entrar agora?" sem entrar —
          // sem ela o botão é uma aposta, e o dossiê já existe para não obrigar …
          <span className="block truncate text-[11px] text-text-muted">{preview}</span>
        )}
      </span>
      {conversa.unread > 0 && (
        // O número, não um ponto: "3 sem ler" e "12 sem ler" pedem urgências
        // diferentes, e um ponto colapsa as duas.
        <span
          className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-medium text-primary-foreground tabular-nums"
          aria-label={`${conversa.unread} ${t("unread")}`}
        >
          {conversa.unread}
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
