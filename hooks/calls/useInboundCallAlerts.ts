"use client";

import { useCallback } from "react";

import { useActiveOrg, usePermission } from "@/hooks/auth/AuthProvider";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { contactLabel, NO_NAME } from "@/lib/contacts/rotulo-do-contato";
import { deliverNotice } from "@/lib/notifications/deliver";
import { isChannelEnabled } from "@/lib/notifications/prefs";
import { createClient } from "@/lib/supabase/browser";

function rowFromRealtime(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { tipo?: unknown; new?: unknown; record?: unknown; payload?: { new?: unknown } };
  if (p.tipo === "reassinado") return null;
  const raw = p.new ?? p.record ?? p.payload?.new;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

export function deveAvisarChamadaEntrante(row: Record<string, unknown>): boolean {
  if (row.provider !== "sip") return false;
  if (row.direction !== "inbound") return false;
  if (row.status === "ended" && row.end_reason === "contact_blocked") return false;
  return true;
}

async function callerName(contactId: string | null, fromNumber: string): Promise<string | null> {
  if (!contactId) return null;
  const supabase = createClient();
  const { data } = await supabase
    .from("contacts")
    .select("display_name, name")
    .eq("id", contactId)
    .maybeSingle();
  const row = data as { display_name?: string | null; name?: string | null } | null;
  const label = contactLabel({ display_name: row?.display_name, name: row?.name, phone_number: fromNumber });
  if (label === NO_NAME || label === phoneForDisplay(fromNumber)) return null;
  return label;
}

export function useInboundCallAlerts(): void {
  const orgId = useActiveOrg()?.orgId ?? null;
  const canSee = usePermission("calls.view");

  const onChange = useCallback((payload: unknown) => {
    const row = rowFromRealtime(payload);
    if (!row) return;
    if (!deveAvisarChamadaEntrante(row)) return;
    if (!isChannelEnabled("call_inbound", "in_app") && !isChannelEnabled("call_inbound", "push")) return;

    const fromNumber = typeof row.peer_phone === "string" ? row.peer_phone : "unknown number";
    const contactId = typeof row.contact_id === "string" ? row.contact_id : null;
    const callId = typeof row.id === "string" ? row.id : undefined;

    void (async () => {
      const name = await callerName(contactId, fromNumber);
      deliverNotice({
        category: "call_inbound",
        kind: "call_inbound",
        title: "Incoming call",
        body: name ? `${name} · ${fromNumber}` : fromNumber,
        corpoSemPrevia: name ?? "",
        tag: callId,
        href: "/app/calls",
      });
    })();
  }, []);

  useRealtimeChannel({
    name: orgId ? `alerts-calls-${orgId}` : "alerts-calls-disabled",
    postgresChanges: orgId
      ? {
          event: "INSERT",
          schema: "public",
          table: "voice_calls",
          filter: `organization_id=eq.${orgId}`,
        }
      : undefined,
    onChange,
    enabled: !!orgId && canSee,
  });
}
