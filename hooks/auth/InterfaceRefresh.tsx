"use client";
import { useCallback, useEffect, useRef } from "react";
import { useT } from "@/hooks/i18n/useT";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { readInterface } from "@/lib/navigation/interface";
import { showOrganizationMismatchNotice } from "@/lib/auth/notice-org-mismatched";
import type { ActiveOrg } from "@/lib/auth/types";
const isDocumentHidden = () => document.visibilityState === "hidden";
export function InterfaceRefresh({
  userId,
  org,
  support,
}: {
  userId: string;
  org: ActiveOrg | null;
  support: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const expected = JSON.stringify(readInterface(org?.interface_settings).settings);
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const pending = useRef(false);
  useEffect(() => {
    const generation = ++epoch.current;
    inFlight.current = false;
    pending.current = false;
    return () => {
      epoch.current = generation + 1;
    };
  }, [userId, org?.orgId, support]);
  const check = useCallback(async () => {
    if (!org || support || isDocumentHidden()) return;
    if (inFlight.current) {
      pending.current = true;
      return;
    }
    const generation = epoch.current;
    inFlight.current = true;
    try {
      do {
        pending.current = false;
        try {
          const response = await fetch("/api/v1/auth/interface", { cache: "no-store" });
          if (response.ok) {
            const result = await response.json();
            if (generation !== epoch.current) return;
            if (result.data?.organization_id !== org.orgId) {
              showOrganizationMismatchNotice({
                daAba: org.name,
                daSessao: result.data?.organization_name ?? result.data?.organization_id ?? null,
                traduzir: t,
              });
            } else if (result.data.signature !== expected) {
              router.refresh();
              toast.info(t("Your navigation was updated. You can stay on this screen."), {
                id: "interface-updated",
              });
            }
          }
        } catch {
          /* Poll/foco/reconexão repetem leitura, sem trocar contexto por falha. */
        }
      } while (generation === epoch.current && pending.current && !isDocumentHidden());
    } finally {
      if (generation === epoch.current) {
        inFlight.current = false;
        pending.current = false;
      }
    }
  }, [org, support, expected, router, t]);
  useRealtimeChannel({
    name: `interface:${userId}:${org?.orgId}`,
    enabled: !!org && !support,
    postgresChanges: {
      event: "UPDATE",
      table: "user_organizations",
      filter: `user_id=eq.${userId}`,
    },
    onChange: () => {
      void check();
    },
  });
  useEffect(() => {
    const refresh = () => {
      void check();
    };
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [check]);
  return null;
}
