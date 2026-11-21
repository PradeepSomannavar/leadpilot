"use client";
import { useEffect } from "react";

export type Chegada = { ancora: string; scrollY: number };

/** LEVA ATÉ A SEÇÃO DA ÂNCORA, QUANDO ELA PASSA A EXISTIR E PARA DE ANDAR (#4083, #3975). */
export function RolagemDeChegada({
  ancora,
  scrollY,
  esperando,
  aoTerminar,
}: Chegada & { esperando: boolean; aoTerminar: () => void }) {
  useEffect(() => {
    if (esperando) return;
    const levar = () => {
      const secao = document.getElementById(ancora);
      if (!secao) return false;
      aoTerminar();
      if (window.scrollY === scrollY) {
        const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        secao.scrollIntoView({ behavior: reduzido ? "auto" : "smooth", block: "start" });
      }
      return true;
    };
    if (levar()) return;
    const observador = new MutationObserver(() => {
      if (levar()) observador.disconnect();
    });
    observador.observe(document.body, { childList: true, subtree: true });
    return () => observador.disconnect();
  }, [ancora, scrollY, esperando, aoTerminar]);
  return null;
}
