"use client";

import { useEffect, useState, type RefObject } from "react";

export const ENCOLHIMENTO_DO_TECLADO = 150;

export function useAlturaVisivel(target: RefObject<HTMLElement | null>, active: boolean): boolean {
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    const element = target.current;
    const vv = window.visualViewport;
    if (!active || !element || !vv) return;
    if (!window.matchMedia?.("(pointer: coarse)").matches) return;

    const root = document.documentElement;
    let largest = 0;
    let width = root.clientWidth;
    const measure = (): boolean => {
      if (root.clientWidth !== width) {
        width = root.clientWidth;
        largest = 0;
      }
      const inScreen = vv.height * vv.scale;
      largest = Math.max(largest, inScreen);
      element.style.setProperty("--vv-altura", `${vv.height}px`);
      element.style.setProperty("--vv-topo", `${vv.offsetTop}px`);
      return inScreen < largest - ENCOLHIMENTO_DO_TECLADO;
    };
    const onChange = () => setKeyboardOpen(measure());

    measure();
    vv.addEventListener("resize", onChange);
    vv.addEventListener("scroll", onChange);
    return () => {
      vv.removeEventListener("resize", onChange);
      vv.removeEventListener("scroll", onChange);
      element.style.removeProperty("--vv-altura");
      element.style.removeProperty("--vv-topo");
      setKeyboardOpen(false);
    };
  }, [target, active]);

  return keyboardOpen;
}
