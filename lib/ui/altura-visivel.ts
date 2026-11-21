"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * Quanto a área visível precisa ficar abaixo da maior já vista para contar
 * como teclado. A barra de endereço do Safari recolhendo muda ~80px;
 */
export const ENCOLHIMENTO_DO_TECLADO = 150;

/** O TECLADO VIRTUAL, MEDIDO ENQUANTO HÁ CONVERSA ABERTA NO CELULAR (F2 da ADR-0006). */
export function useAlturaVisivel(alvo: RefObject<HTMLElement | null>, ativo: boolean): boolean {
  const [tecladoAberto, setTecladoAberto] = useState(false);

  useEffect(() => {
    const elemento = alvo.current;
    const vv = window.visualViewport;
    if (!ativo || !elemento || !vv) return;
    if (!window.matchMedia?.("(pointer: coarse)").matches) return;

    const raiz = document.documentElement;
    let maior = 0;
    let largura = raiz.clientWidth;
    const medir = (): boolean => {
      if (raiz.clientWidth !== largura) {
        largura = raiz.clientWidth;
        maior = 0;
      }
      const naTela = vv.height * vv.scale;
      maior = Math.max(maior, naTela);
      elemento.style.setProperty("--vv-altura", `${vv.height}px`);
      elemento.style.setProperty("--vv-topo", `${vv.offsetTop}px`);
      return naTela < maior - ENCOLHIMENTO_DO_TECLADO;
    };
    const aoMudar = () => setTecladoAberto(medir());

    // A primeira medida só registra a régua: com ela a altura é a maior vista.
    medir();
    vv.addEventListener("resize", aoMudar);
    vv.addEventListener("scroll", aoMudar);
    return () => {
      vv.removeEventListener("resize", aoMudar);
      vv.removeEventListener("scroll", aoMudar);
      elemento.style.removeProperty("--vv-altura");
      elemento.style.removeProperty("--vv-topo");
      setTecladoAberto(false);
    };
  }, [alvo, ativo]);

  return tecladoAberto;
}
