"use client";
import { useCallback, useEffect, useState } from "react";

export const DENSITY_KEY = "quadro:densidade";

export type BoardDensity = "confortavel" | "compacta";

export function useBoardDensity(): {
  densidade: BoardDensity;
  compacta: boolean;
  alternar: () => void;
} {
  const [density, setDensity] = useState<BoardDensity>("confortavel");

  useEffect(() => {
    try {
      if (window.localStorage.getItem(DENSITY_KEY) === "compacta") {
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
      const next: BoardDensity = current === "compacta" ? "confortavel" : "compacta";
      try {
        window.localStorage.setItem(DENSITY_KEY, next);
      } catch {
        // idem: gravar é o ideal, não o requisito.
      }
      return next;
    });
  }, []);

  return { densidade: density, compacta: density === "compacta", alternar: toggle };
}
