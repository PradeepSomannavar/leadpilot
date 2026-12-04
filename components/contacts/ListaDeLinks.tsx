"use client";

import type { MouseEvent } from "react";
import { useT } from "@/hooks/i18n/useT";
import { TIPOS_DE_LINK } from "@/lib/leads/links-de-contato";

interface Props {
  links: ReadonlyArray<{ tipo: string; href: string }>;
  aoClicarNoLink?: (e: MouseEvent<HTMLAnchorElement>) => void;
}

export function ListaDeLinks({ links, aoClicarNoLink: onClickInLink }: Props) {
  const t = useT();
  const safeItems = links.filter(({ href }) => /^https?:\/\//i.test(href));

  if (safeItems.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1">
      {safeItems.map(({ tipo: typeLocal, href }) => {
        const definition = TIPOS_DE_LINK.find((d) => d.id === typeLocal);
        const label = definition ? t(definition.rotulo) : typeLocal;
        return (
          <a
            key={typeLocal}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            title={`${label} — ${href}`}
            aria-label={`${t("Open")} ${label}`}
            onClick={onClickInLink}
            className="rounded-md border border-border px-1.5 py-0.5 text-[11px] leading-4 text-text-muted hover:border-accent hover:text-accent"
          >
            {definition?.curto ?? typeLocal}
          </a>
        );
      })}
    </div>
  );
}
