"use client";

import { useEffect, useRef, type ReactNode } from "react";

export const BANNERS_VARIABLE = "--faixas-de-cima";

export function TopBanners({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const publish = () =>
      root.style.setProperty(
        BANNERS_VARIABLE,
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(BANNERS_VARIABLE);
    };
  }, []);

  return (
    <div ref={ref} className="sticky top-0 z-50">
      {children}
    </div>
  );
}
