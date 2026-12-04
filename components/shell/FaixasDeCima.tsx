"use client";

import { useEffect, useRef, type ReactNode } from "react";

export const VARIAVEL_DAS_FAIXAS = "--faixas-de-cima";

export function FaixasDeCima({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const publish = () =>
      root.style.setProperty(
        VARIAVEL_DAS_FAIXAS,
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(VARIAVEL_DAS_FAIXAS);
    };
  }, []);

  return (
    <div ref={ref} className="sticky top-0 z-50">
      {children}
    </div>
  );
}
