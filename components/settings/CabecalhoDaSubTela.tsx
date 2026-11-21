import Link from "next/link";
import type { ReactNode } from "react";

import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/** O cabeçalho comum das SUBTELAS de Configurações. */
export function CabecalhoDaSubTela({
  titulo,
  idioma,
  className,
  tituloClassName = "text-2xl font-semibold tracking-tight",
  children,
}: {
  /** Título da subtela — já traduzido por quem conhece o idioma da sessão. */
  titulo?: ReactNode;
  idioma: Idioma;
  /** Classe do `<header>`, para a tela que já tinha um espaçamento próprio. */
  className?: string;
  /** Classe do `<h1>`, para a tela que já usava outro tamanho de título. */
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
        {traduzir("Back to Settings", idioma)}
      </Link>
      {titulo != null ? <h1 className={tituloClassName}>{titulo}</h1> : null}
      {children}
    </header>
  );
}
