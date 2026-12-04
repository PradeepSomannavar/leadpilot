"use client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";


export interface RefetchDeSeguranca {
  divergencias: number;
  ultimaDivergencia: number | null;
  ultimaVerificacao: number | null;
}

interface Opts<T> {
  queryKey: readonly unknown[];
  assinatura: (value: T | undefined) => string;
  ultimaEntrega: RefObject<number | null>;
  intervaloMs?: number;
  enabled?: boolean;
}

export function useRefetchDeSeguranca<T>({
  queryKey,
  assinatura: signature,
  ultimaEntrega: lastDelivery,
  intervaloMs: intervalMs = 45_000,
  enabled = true,
}: Opts<T>): RefetchDeSeguranca {
  const qc = useQueryClient();
  const [state, setState] = useState<RefetchDeSeguranca>({
    divergencias: 0,
    ultimaDivergencia: null,
    ultimaVerificacao: null,
  });
  const signatureRef = useRef(signature);
  useEffect(() => {
    signatureRef.current = signature;
  }, [signature]);

  const verify = useCallback(async () => {
    const before = signatureRef.current(qc.getQueryData<T>(queryKey));

    await qc.refetchQueries({ queryKey, exact: true });

    const after = signatureRef.current(qc.getQueryData<T>(queryKey));

    setState((prev) => {
      const changed = after !== before;
      const delivery = lastDelivery.current;
      const channelBrought =
        delivery !== null && (prev.ultimaVerificacao === null || delivery > prev.ultimaVerificacao);
      const lost = changed && !channelBrought;
      return {
        divergencias: lost ? prev.divergencias + 1 : prev.divergencias,
        ultimaDivergencia: lost ? Date.now() : prev.ultimaDivergencia,
        ultimaVerificacao: Date.now(),
      };
    });
  }, [qc, queryKey, lastDelivery]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void verify();
    }, intervalMs);

    const onReturn = () => {
      if (document.visibilityState === "visible") void verify();
    };
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [enabled, intervalMs, verify]);

  return state;
}
