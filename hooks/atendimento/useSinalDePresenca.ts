"use client";

/** O EMISSOR — a tela aberta dizendo que está aberta. */

import { useEffect } from "react";

import { deveEmitirSinal, INTERVALO_DO_SINAL_SEGUNDOS } from "@/lib/atendimento/presenca";

/** A rota do emissor. Uma só, e ela escreve uma coluna. */
export const URL_DO_SINAL_DE_PRESENCA = "/api/v1/attendants/presence";

/** Bate o sinal de presença enquanto a tela existir. */
export function useSinalDePresenca(ativo: boolean): void {
  useEffect(() => {
    if (!ativo) return;

    let ultimoEnvioEm: Date | null = null;
    let parado = false;

    const bater = () => {
      const agora = new Date();
      if (parado || !deveEmitirSinal({ ultimoEnvioEm, now: agora })) return;
      // Marca ANTES de enviar: o espaçamento é o teto de custo, e uma resposta
      // lenta não pode virar duas escritas no mesmo minuto.
      ultimoEnvioEm = agora;
      void fetch(URL_DO_SINAL_DE_PRESENCA, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => {
        // Silencioso de propósito: perder uma batida não é erro para quem usa a
        // tela — o prazo do sinal tolera duas perdidas seguidas e o próximo
        // tique recoloca a pessoa como presente. Falha aqui não vira toast nem
        // console: é sinal de vida, não operação da pessoa.
      });
    };

    // Primeira batida no MOUNT, não no primeiro tique: abrir a tela marca
    // presença em menos de um segundo, e não no fim do intervalo.
    bater();
    const tique = window.setInterval(bater, INTERVALO_DO_SINAL_SEGUNDOS * 1000);

    // Voltar para a aba bate na hora. Navegador em segundo plano alinha timers a
    // 1/min (Chrome, depois de ~5 min) e alguns os suspendem:
    const aoVoltar = () => {
      if (document.visibilityState === "visible") bater();
    };
    document.addEventListener("visibilitychange", aoVoltar);

    return () => {
      parado = true;
      window.clearInterval(tique);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [ativo]);
}
