"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

export function BarraDeProgressoNavegacao() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const routeCurrent = useRef(pathname);
  useEffect(() => {
    routeCurrent.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const t1 = setTimeout(() => {
      setProgress(100);
    }, 0);
    const t2 = setTimeout(() => {
      setVisible(false);
      setProgress(0);
    }, 200);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [pathname, searchParams]);

  useEffect(() => {
    const scheduled: ReturnType<typeof setTimeout>[] = [];
    const schedule = (fn: () => void, ms: number) => {
      scheduled.push(setTimeout(fn, ms));
    };

    const onClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement)?.closest("a");
      if (!target) return;

      const href = target.getAttribute("href");
      if (!href) return;

      if (
        target.target === "_blank" ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.altKey ||
        href.startsWith("#") ||
        href.startsWith("mailto:") ||
        href.startsWith("tel:")
      ) {
        return;
      }

      const urlDestination = new URL(target.href, window.location.href);
      if (urlDestination.origin !== window.location.origin) return;

      const sameDestination =
        urlDestination.pathname === routeCurrent.current && urlDestination.search === window.location.search;

      if (!sameDestination) {
        setVisible(true);
        setProgress(25);
        schedule(() => setProgress((p) => (p === 25 ? 65 : p)), 180);
        schedule(() => setProgress((p) => (p === 65 ? 85 : p)), 450);
      }
    };

    document.addEventListener("click", onClick, { capture: true });
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      for (const id of scheduled) clearTimeout(id);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top,0px)] z-[9999] h-[2px] bg-transparent"
    >
      <div
        className="h-full bg-primary shadow-[0_0_8px_var(--color-primary)] transition-[width,opacity] duration-base ease-out"
        style={{
          width: `${progress}%`,
          opacity: progress === 100 ? 0 : 1,
        }}
      />
    </div>
  );
}
