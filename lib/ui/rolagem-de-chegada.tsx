"use client";
import { useEffect } from "react";

export type ScrollArrival = { ancora: string; scrollY: number };

export function ArrivalScroll({
  ancora: anchor,
  scrollY,
  esperando: waiting,
  aoTerminar: onFinish,
}: ScrollArrival & { esperando: boolean; aoTerminar: () => void }) {
  useEffect(() => {
    if (waiting) return;
    const move = () => {
      const section = document.getElementById(anchor);
      if (!section) return false;
      onFinish();
      if (window.scrollY === scrollY) {
        const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        section.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }
      return true;
    };
    if (move()) return;
    const observer = new MutationObserver(() => {
      if (move()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [anchor, scrollY, waiting, onFinish]);
  return null;
}
