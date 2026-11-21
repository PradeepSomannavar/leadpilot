"use client";

import { ListaDeLinks } from "@/components/contacts/ListaDeLinks";
import { useT } from "@/hooks/i18n/useT";
import type { Lead } from "@/lib/types/leads";
import { EnvelopeSimple, Phone } from "@/lib/ui/icons";

interface Props {
  lead: Pick<Lead, "contact_phone" | "contact_email" | "contact_links">;
}

/** Telefone, e-mail e links do CONTATO, no card do funil. */
export function ContatoNoCard({ lead }: Props) {
  const t = useT();
  const telefone = lead.contact_phone;
  const email = lead.contact_email;
  const links = (lead.contact_links ?? []).filter(({ href }) => /^https?:\/\//i.test(href));

  if (!telefone && !email && links.length === 0) return null;

  return (
    <div className="mt-1 space-y-1 text-xs text-text-muted" data-testid="contato-no-card">
      {(telefone || email) && (
        <div className="flex min-w-0 items-center gap-2">
          {telefone && (
            <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
              <Phone size={12} aria-hidden />
              <span className="sr-only">{t("Phone")}: </span>
              {telefone}
            </span>
          )}
          {email && (
            <span className="inline-flex min-w-0 items-center gap-1">
              <EnvelopeSimple size={12} aria-hidden />
              <span className="sr-only">{t("Email")}: </span>
              <span className="truncate">{email}</span>
            </span>
          )}
        </div>
      )}
      {links.length > 0 && (
        <ListaDeLinks links={links} aoClicarNoLink={(e) => e.stopPropagation()} />
      )}
    </div>
  );
}
