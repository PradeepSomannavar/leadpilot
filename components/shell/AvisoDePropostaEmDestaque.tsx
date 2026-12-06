"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useAgentInbox, type AgentInboxItem } from "@/hooks/ai/useAgentInbox";
import { usePrefetchPorIntencao } from "@/hooks/navigation/prefetchPorIntencao";
import { useT } from "@/hooks/i18n/useT";
import { interfaceDestinations } from "@/lib/navigation/interface";

const KIND_PROPOSAL_READY = "proposta_pronta_para_revisao";

export function AvisoDePropostaEmDestaque() {
  const { user, activeOrg } = useAuth();
  if (
    !interfaceDestinations(
      activeOrg?.interface_settings,
      user.is_platform_admin && !user.support,
      activeOrg?.role ?? null,
    ).some((d) => d.href === "/app/ai/inbox")
  )
    return null;
  return <NoticeVisible />;
}

function NoticeVisible() {
  const t = useT();
  const { data } = useAgentInbox("open");
  const intent = usePrefetchPorIntencao();
  const seenItems = useRef<Set<string> | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [currentLocal, setCurrent] = useState<AgentInboxItem | null>(null);
  const [inCustomer, setInCustomer] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInCustomer(true);
  }, []);
  const bodyLocal = t("The AI prepared a proposal. Check it before sending.");

  useEffect(() => {
    if (!data) return;
    const itemsLocal = data.items;
    if (seenItems.current === null) {
      seenItems.current = new Set(itemsLocal.map((i) => i.id));
      return;
    }
    const registered = seenItems.current;
    const newLocal = itemsLocal.find((i) => i.kind === KIND_PROPOSAL_READY && !registered.has(i.id));
    for (const i of itemsLocal) registered.add(i.id);
    if (!newLocal || dismissed.has(newLocal.id)) return;
    setCurrent((previous) => (previous?.id === newLocal.id ? previous : newLocal));
  }, [data, dismissed]);

  useEffect(() => {
    if (!currentLocal || !data) return;
    if (!data.items.some((i) => i.id === currentLocal.id)) setCurrent(null);
  }, [currentLocal, data]);

  if (!inCustomer || !currentLocal) return null;
  const destinationLocal = currentLocal.destination.estado === "disponivel" ? currentLocal.destination.href : "/app/ai/inbox";

  function dismiss(): void {
    if (!currentLocal) return;
    const id = currentLocal.id;
    setDismissed((before) => new Set(before).add(id));
    setCurrent(null);
  }

  return createPortal(
    <div
      role="alert"
      data-testid="aviso-proposta-destaque"
      className="fixed right-4 bottom-4 z-50 w-80 max-md:bottom-[calc(var(--rodape-ocupado,0px)+1rem)] rounded-lg border border-border bg-card p-4 shadow-lg"
    >
      <p className="text-sm font-medium">{currentLocal.title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{bodyLocal}</p>
      <div className="mt-3 flex gap-2">
        <Button asChild size="sm">
          <Link href={destinationLocal} onClick={dismiss} {...intent(destinationLocal)}>
            {t("Open proposal")}
          </Link>
        </Button>
        <Button size="sm" variant="outline" onClick={dismiss} data-testid="aviso-proposta-dispensar">
          {t("Dismiss")}
        </Button>
      </div>
    </div>,
    document.body,
  );
}
