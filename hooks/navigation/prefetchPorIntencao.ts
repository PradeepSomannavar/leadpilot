"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";

/** PREFETCH POR INTENÇÃO — para o menu, que antes prefetchava a árvore inteira. */
export function usePrefetchPorIntencao() {
  const router = useRouter();
  const jaPedidos = useRef(new Set<string>());

  return useCallback(
    (href: string) => {
      const pedir = () => {
        if (jaPedidos.current.has(href)) return;
        jaPedidos.current.add(href);
        router.prefetch(href);
      };
      return { prefetch: false as const, onPointerEnter: pedir, onFocus: pedir };
    },
    [router],
  );
}
