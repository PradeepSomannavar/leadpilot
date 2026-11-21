"use client";
import { useCallback, useEffect, useState } from "react";

/** Onde a escolha mora. Constante exportada para o teste não repetir o literal. */
export const CHAVE_DA_DENSIDADE = "quadro:densidade";

export type DensidadeDoQuadro = "confortavel" | "compacta";

/** A densidade do quadro (issue #3461, item 2), guardada no NAVEGADOR. */
export function useDensidadeDoQuadro(): {
  densidade: DensidadeDoQuadro;
  compacta: boolean;
  alternar: () => void;
} {
  const [densidade, setDensidade] = useState<DensidadeDoQuadro>("confortavel");

  useEffect(() => {
    try {
      if (window.localStorage.getItem(CHAVE_DA_DENSIDADE) === "compacta") {
        setDensidade("compacta");
      }
    } catch {
      // `localStorage` bloqueado (modo privado de alguns navegadores, política
      // de cookies): a preferência não é essencial — o quadro fica confortável,
      // que é o padrão, e a tela continua funcionando.
    }
  }, []);

  const alternar = useCallback(() => {
    setDensidade((atual) => {
      const proxima: DensidadeDoQuadro = atual === "compacta" ? "confortavel" : "compacta";
      try {
        window.localStorage.setItem(CHAVE_DA_DENSIDADE, proxima);
      } catch {
        // idem: gravar é o ideal, não o requisito.
      }
      return proxima;
    });
  }, []);

  return { densidade, compacta: densidade === "compacta", alternar };
}
