"use client";
import { createContext, useContext, useMemo, useState, useEffect, type ReactNode } from "react";
import { resetRealtimeAuthentication } from "@/lib/supabase/browser";
import { createPortal } from "react-dom";

const Context = createContext<{ begin: (label: string) => void; cancel: () => void } | null>(null);
export const NOTICE = "support-context-transition";

function noticeSubsequentOnDocument() {
  let notice: string | null, thisLocal: string | null;
  try { notice = localStorage.getItem(NOTICE); thisLocal = sessionStorage.getItem(NOTICE); } catch { return false; }
  if (notice === thisLocal) return false;
  return Number(notice) > Date.now() - performance.now();
}

export function OrganizationTransitionProvider({ children }: { children: ReactNode }) {
  const parent = useContext(Context);
  const [pending, setPending] = useState<string | null>(null);
  const controls = useMemo(() => ({ begin: (label: string) => { resetRealtimeAuthentication(); setPending(label); }, cancel: () => setPending(null) }), []);
  useEffect(() => {
    if (parent) return;
    const reload = () => {
      try {
        const consumed = localStorage.getItem(NOTICE);
        if (consumed !== null) sessionStorage.setItem(NOTICE, consumed);
      } catch { /* armazenamento bloqueado: a aba segue sem o carimbo */ }
      resetRealtimeAuthentication();
      setPending("Updating support session…");
      window.location.reload();
    };
    const changed = (event: StorageEvent) => { if (event.key === NOTICE) reload(); };
    window.addEventListener("storage", changed);
    if (noticeSubsequentOnDocument()) reload();
    return () => window.removeEventListener("storage", changed);
  }, [parent]);
  if (parent) return children;
  return <Context.Provider value={controls}>
    {children}
    {pending !== null && createPortal(<div role="status" aria-live="polite" data-testid="organization-transition"
      className="fixed inset-0 z-[2147483647] flex items-center justify-center bg-background text-foreground">
      {pending}
    </div>, document.body)}
  </Context.Provider>;
}

export function useOrganizationTransition() {
  const value = useContext(Context);
  if (!value) throw new Error("OrganizationTransitionProvider ausente");
  return value;
}
