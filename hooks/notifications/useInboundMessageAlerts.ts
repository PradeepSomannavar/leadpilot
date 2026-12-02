"use client";

import { useCallback, useEffect } from "react";

import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { getOpenConversationId } from "@/hooks/notifications/OpenConversationContext";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { avatarUrlServivel } from "@/lib/notifications/avatar_url";
import { entregarAviso } from "@/lib/notifications/deliver";
import { shouldNotifyInbound } from "@/lib/notifications/policy";
import { corpoDoAvisoDeMensagem } from "@/lib/notifications/push_payload";
import { syncPushSubscription } from "@/lib/notifications/push_client";
import { conteudoNaTelaBloqueadaWriteSchema, type ConteudoNaTelaBloqueada } from "@/lib/schemas/settings";

function tabFocused(): boolean {
  if (typeof document === "undefined") return false;
  return document.visibilityState === "visible" && document.hasFocus();
}

function rowFromRealtime(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as {
    tipo?: unknown;
    new?: unknown;
    record?: unknown;
    payload?: { new?: unknown };
  };
  if (p.tipo === "reassinado") return null;
  const raw = p.new ?? p.record ?? p.payload?.new;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}


async function routeContact(contactId: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(`/api/v1/contacts/${contactId}`, { credentials: "include" });
    if (!r.ok) return null;
    const json = (await r.json()) as { data?: unknown };
    const value = json.data;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function contactNotifyBits(contactId: string): Promise<{
  title: string;
  icon?: string;
  pessoal: boolean;
}> {
  const row = await routeContact(contactId);
  const personal = (row as { is_personal?: boolean } | null)?.is_personal === true;
  const title = nomeDoContato(row as { display_name?: string | null; name?: string | null } | null) ?? "New message";
  let icon: string | undefined;
  try {
    const r = await fetch(`/api/v1/contacts/${contactId}/avatar`, {
      credentials: "include",
      redirect: "follow",
    });
    icon = r.ok ? avatarUrlServivel(r.url, window.location.origin) : undefined;
  } catch {
  }
  return { title, icon, pessoal: personal };
}

async function contactIdFromRow(
  row: Record<string, unknown>,
  conversationId: string | null,
): Promise<string | null> {
  if (typeof row.contact_id === "string") return row.contact_id;
  if (!conversationId) return null;
  try {
    const r = await fetch(`/api/v1/conversations/${conversationId}`, { credentials: "include" });
    if (!r.ok) return null;
    const json = (await r.json()) as { data?: { contact_id?: string | null } | null };
    const c = json.data;
    return typeof c?.contact_id === "string" ? c.contact_id : null;
  } catch {
    return null;
  }
}

async function noticeDecision(
  conversationId: string | null,
): Promise<{ avisar: boolean; conteudo: ConteudoNaTelaBloqueada; canal: string }> {
  const withoutResponse = { avisar: true, conteudo: "oculto" as const, canal: "unknown" };
  if (!conversationId) return withoutResponse;
  try {
    const r = await fetch(`/api/v1/conversations/${conversationId}/aviso-de-mensagem`, {
      credentials: "include",
    });
    if (!r.ok) return withoutResponse;
    const json = (await r.json()) as {
      data?: { avisar?: unknown; conteudo?: unknown; canal?: unknown } | null;
    };
    const content = conteudoNaTelaBloqueadaWriteSchema.safeParse(json.data?.conteudo);
    return {
      avisar: json.data?.avisar !== false,
      conteudo: content.success ? content.data : "oculto",
      canal: typeof json.data?.canal === "string" ? json.data.canal : "unknown",
    };
  } catch {
    return withoutResponse;
  }
}

export function useInboundMessageAlerts(): void {
  const orgId = useActiveOrg()?.orgId ?? null;

  useEffect(() => {
    if (!orgId) return;
    void syncPushSubscription();
  }, [orgId]);

  const onChange = useCallback((payload: unknown) => {
    const row = rowFromRealtime(payload);
    if (!row) return;
    const conversationId = typeof row.conversation_id === "string" ? row.conversation_id : null;
    const direction = typeof row.direction === "string" ? row.direction : null;
    if (
      !shouldNotifyInbound({
        direction,
        conversationId,
        openConversationId: getOpenConversationId(conversationId),
        tabFocused: tabFocused(),
        tipo: (payload as { tipo?: unknown }).tipo,
        metadata: row.metadata,
      })
    ) {
      return;
    }
    void (async () => {
      const { avisar: notify, conteudo: content, canal: channel } = await noticeDecision(conversationId);
      if (!notify) return;
      const contactId = await contactIdFromRow(row, conversationId);
      const bits = contactId
        ? await contactNotifyBits(contactId)
        : { title: "New message" as const, icon: undefined, pessoal: false };
      if (bits.pessoal) return;
      const { body, corpoSemPrevia: bodyWithoutPreview } = corpoDoAvisoDeMensagem(
        typeof row.type === "string" ? row.type : "text",
        typeof row.body === "string" ? row.body : null,
      );
      entregarAviso({
        category: "message",
        kind: "message_inbound",
        title: bits.title,
        body,
        corpoDoCliente: row.type === "text" || typeof row.type !== "string",
        tag: conversationId ?? undefined,
        href: conversationId ? `/app/inbox?id=${conversationId}` : undefined,
        icon: bits.icon,
        corpoSemPrevia: bodyWithoutPreview,
        canal: channel,
        conteudo: content,
      });
    })();
  }, []);

  useRealtimeChannel({
    name: orgId ? `alerts-messages-${orgId}` : "alerts-messages-disabled",
    postgresChanges: orgId
      ? {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `organization_id=eq.${orgId}`,
        }
      : undefined,
    onChange,
    enabled: !!orgId,
  });
}
