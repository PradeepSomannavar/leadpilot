"use client";


import { type CSSProperties, type ReactNode, createElement } from "react";

import { marcaDoCanal, rotuloAcessivelDoCanal } from "@/lib/channels/marca-do-canal";
import { idiomaAtual } from "@/lib/i18n/IdiomaProvider";


export function MarcaDoCanal({ canal: channel }: { canal?: string | null }) {
  const brand = marcaDoCanal(channel);
  const label = rotuloAcessivelDoCanal(brand, idiomaAtual());
  const Icon = brand.Icone;
  return (
    <span className="inline-flex items-center" style={{ color: brand.cor }} title={label}>
      {Icon ? <Icon size={18} weight="fill" aria-hidden /> : null}
      {}
      <span className="sr-only">{label}</span>
    </span>
  );
}


export function aderecosDoAviso(
  channel?: string | null,
): { icon: ReactNode; style: CSSProperties } | null {
  if (channel === undefined || channel === null) return null;
  const brand = marcaDoCanal(channel);
  return {
    icon: createElement(MarcaDoCanal, { canal: channel }),
    style: { borderLeft: `3px solid ${brand.cor}` },
  };
}
