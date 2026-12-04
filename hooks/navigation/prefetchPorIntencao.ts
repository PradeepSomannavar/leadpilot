"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef } from "react";

export function usePrefetchPorIntencao() {
  const router = useRouter();
  const alreadyRequested = useRef(new Set<string>());

  return useCallback(
    (href: string) => {
      const request = () => {
        if (alreadyRequested.current.has(href)) return;
        alreadyRequested.current.add(href);
        router.prefetch(href);
      };
      return { prefetch: false as const, onPointerEnter: request, onFocus: request };
    },
    [router],
  );
}
