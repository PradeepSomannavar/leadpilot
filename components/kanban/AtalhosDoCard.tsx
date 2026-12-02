"use client";

import { useMemo } from "react";
import type { Icon as PhosphorIcon } from "@phosphor-icons/react";

import { useContact } from "@/hooks/contacts/useContact";
import { useT } from "@/hooks/i18n/useT";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  atalhosParaExibir,
  type DadosDoAtalho,
  type IconeDeAtalho,
} from "@/lib/leads/atalhos-do-card";
import {
  EnvelopeSimple,
  FileText,
  Globe,
  LinkIcon,
  MapPin,
  Phone,
  Receipt,
  ShoppingCart,
} from "@/lib/ui/icons";


const ICON_OF_SHORTCUT: Record<IconeDeAtalho, PhosphorIcon> = {
  telefone: Phone,
  carrinho: ShoppingCart,
  link: LinkIcon,
  boleto: Receipt,
  documento: FileText,
  mapa: MapPin,
  email: EnvelopeSimple,
  site: Globe,
};

interface Props {
  atalhos: unknown;
  lead?: { id?: string | null; custom_fields?: Record<string, unknown> | null } | null;
  contactId?: string | null;
}

export function AtalhosDoNegocio({ atalhos: shortcuts, lead, contactId }: Props) {
  const hasAny = Array.isArray(shortcuts) && shortcuts.length > 0;
  if (!hasAny) return null;
  return <WithContact atalhos={shortcuts} lead={lead} contactId={contactId} />;
}

function WithContact({ atalhos: shortcutsLocal, lead, contactId }: Props) {
  const t = useT();
  const { data } = useContact(contactId ?? "");
  const contact = data?.data ?? null;

  const dataLocal = useMemo<DadosDoAtalho>(
    () => ({
      telefone: contact?.phone_number ?? null,
      nome:
        nomeDoContato({ name: contact?.name, display_name: contact?.display_name }) ?? null,
      email: contact?.email ?? null,
      lead: { id: lead?.id ?? null, campos: lead?.custom_fields ?? null },
      contato: { id: contact?.id ?? null, campos: contact?.custom_fields ?? null },
    }),
    [contact, lead],
  );

  const visibleItems = useMemo(() => atalhosParaExibir(shortcutsLocal, dataLocal), [shortcutsLocal, dataLocal]);
  if (visibleItems.length === 0) return null;

  return (
    <ul
      className="flex flex-wrap gap-1.5"
      aria-label={t("Deal shortcuts")}
      data-testid="atalhos-do-negocio"
    >
      {visibleItems.map((shortcut) => {
        const IconLocal = ICON_OF_SHORTCUT[shortcut.icone];
        return (
          <li key={`${shortcut.rotulo}-${shortcut.href}`}>
            <a
              href={shortcut.href}
              {...(shortcut.externo ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              data-atalho={shortcut.icone}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-text hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <IconLocal size={12} weight="regular" aria-hidden className="shrink-0" />
              <span className="truncate">{shortcut.rotulo}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
