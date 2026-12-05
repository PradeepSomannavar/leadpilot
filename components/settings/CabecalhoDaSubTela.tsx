import Link from "next/link";
import type { ReactNode } from "react";

import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function CabecalhoDaSubTela({
  titulo: title,
  idioma,
  className,
  tituloClassName: titleClassName = "text-2xl font-semibold tracking-tight",
  children,
}: {
  titulo?: ReactNode;
  idioma: Idioma;
  className?: string;
  tituloClassName?: string;
  children?: ReactNode;
}) {
  return (
    <header className={className}>
      <Link
        href="/app/settings"
        data-testid="voltar-para-configuracoes"
        className="mb-2 flex w-fit items-center gap-1 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        <span aria-hidden="true">←</span>
        {translate("Back to Settings", idioma)}
      </Link>
      {title != null ? <h1 className={titleClassName}>{title}</h1> : null}
      {children}
    </header>
  );
}
