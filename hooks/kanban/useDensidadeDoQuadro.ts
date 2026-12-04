"use client";
import { useCallback, useEffect, useState } from "react";

export const CHAVE_DA_DENSIDADE = "quadro:densidade";

export type DensidadeDoQuadro = "confortavel" | "compacta";

export function useDensidadeDoQuadro(): {
  densidade: DensidadeDoQuadro;
  compacta: boolean;
  alternar: () => void;
} {
  const [density, setDensity] = useState<DensidadeDoQuadro>("confortavel");

  useEffect(() => {
    try {
      if (window.localStorage.getItem(CHAVE_DA_DENSIDADE) === "compacta") {
        setDensity("compacta");
      }
    } catch {
      // `localStorage` bloqueado (modo privado de alguns navegadores, política
      // de cookies): a preferência não é essencial — o quadro fica confortável,
      // que é o padrão, e a tela continua funcionando.
    }
  }, []);

  const toggle = useCallback(() => {
    setDensity((current) => {
      const next: DensidadeDoQuadro = current === "compacta" ? "confortavel" : "compacta";
      try {
        window.localStorage.setItem(CHAVE_DA_DENSIDADE, next);
      } catch {
        // idem: gravar é o ideal, não o requisito.
      }
      return next;
    });
  }, []);

  return { densidade: density, compacta: density === "compacta", alternar: toggle };
}
