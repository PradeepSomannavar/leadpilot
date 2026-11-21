"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** A altura das faixas de cima, publicada no `<html>` para quem precisa descontá-la. */
export const VARIAVEL_DAS_FAIXAS = "--faixas-de-cima";

/** AS FAIXAS DO TOPO (canal caído, impersonação, cobrança) E A ALTURA DELAS. */
export function FaixasDeCima({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    const raiz = document.documentElement;
    const publicar = () =>
      raiz.style.setProperty(
        VARIAVEL_DAS_FAIXAS,
        `${Math.ceil(elemento.getBoundingClientRect().height)}px`,
      );
    publicar();
    const observador = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publicar);
    observador?.observe(elemento);
    return () => {
      observador?.disconnect();
      raiz.style.removeProperty(VARIAVEL_DAS_FAIXAS);
    };
  }, []);

  return (
    <div ref={ref} className="sticky top-0 z-50">
      {children}
    </div>
  );
}
