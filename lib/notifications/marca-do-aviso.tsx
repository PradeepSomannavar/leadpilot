"use client";

/** A marca do canal dentro do aviso de mensagem nova (issue #4094, saída 2). */
import { type CSSProperties, type ReactNode, createElement } from "react";

import { marcaDoCanal, rotuloAcessivelDoCanal } from "@/lib/channels/marca-do-canal";
import { idiomaAtual } from "@/lib/i18n/IdiomaProvider";

/** O ícone da rede + o nome dela em texto para leitor de tela. */
export function MarcaDoCanal({ canal }: { canal?: string | null }) {
  const marca = marcaDoCanal(canal);
  const rotulo = rotuloAcessivelDoCanal(marca, idiomaAtual());
  const Icone = marca.Icone;
  return (
    <span className="inline-flex items-center" style={{ color: marca.cor }} title={rotulo}>
      {Icone ? <Icone size={18} weight="fill" aria-hidden /> : null}
      {/* Cor não é informação acessível: daltonismo não distingue a faixa. */}
      <span className="sr-only">{rotulo}</span>
    </span>
  );
}

/**
 * O que o aviso precisa para mostrar o canal. Devolve `null` quando o chamador
 * não declarou canal nenhum — e aí o toast sai exatamente como sempre foi …
 */
export function aderecosDoAviso(
  canal?: string | null,
): { icon: ReactNode; style: CSSProperties } | null {
  if (canal === undefined || canal === null) return null;
  const marca = marcaDoCanal(canal);
  return {
    icon: createElement(MarcaDoCanal, { canal }),
    style: { borderLeft: `3px solid ${marca.cor}` },
  };
}
