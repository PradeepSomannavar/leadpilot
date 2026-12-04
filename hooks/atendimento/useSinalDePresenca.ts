"use client";


import { useEffect } from "react";

import { shouldEmitSignal, SIGNAL_INTERVAL_SECONDS } from "@/lib/atendimento/presenca";

export const URL_DO_SINAL_DE_PRESENCA = "/api/v1/attendants/presence";

export function useSinalDePresenca(active: boolean): void {
  useEffect(() => {
    if (!active) return;

    let lastSentAt: Date | null = null;
    let stopped = false;

    const match = () => {
      const now = new Date();
      if (stopped || !shouldEmitSignal({ ultimoEnvioEm: lastSentAt, now: now })) return;
      lastSentAt = now;
      void fetch(URL_DO_SINAL_DE_PRESENCA, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => {
      });
    };

    match();
    const tick = window.setInterval(match, SIGNAL_INTERVAL_SECONDS * 1000);

    const onReturn = () => {
      if (document.visibilityState === "visible") match();
    };
    document.addEventListener("visibilitychange", onReturn);

    return () => {
      stopped = true;
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [active]);
}
