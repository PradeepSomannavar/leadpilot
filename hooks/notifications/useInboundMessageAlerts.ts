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

/** postgres_changes entrega `{ new }`; alguns mocks aninham em `payload`. */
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


/** ⚠️ POR QUE ESTA LEITURA PASSA PELA ROTA, E NÃO PELO SUPABASE DO BROWSER. */
async function contatoDaRota(contactId: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(`/api/v1/contacts/${contactId}`, { credentials: "include" });
    if (!r.ok) return null;
    const json = (await r.json()) as { data?: unknown };
    const dado = json.data;
    if (!dado || typeof dado !== "object" || Array.isArray(dado)) return null;
    return dado as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function contactNotifyBits(contactId: string): Promise<{
  title: string;
  icon?: string;
  /** Spec 21, caminho 1: pessoal não entrega aviso — a linha já traz a marca. */
  pessoal: boolean;
}> {
  const row = await contatoDaRota(contactId);
  const pessoal = (row as { is_personal?: boolean } | null)?.is_personal === true;
  const title = nomeDoContato(row as { display_name?: string | null; name?: string | null } | null) ?? "New message";
  let icon: string | undefined;
  try {
    const r = await fetch(`/api/v1/contacts/${contactId}/avatar`, {
      credentials: "include",
      redirect: "follow",
    });
    icon = r.ok ? avatarUrlServivel(r.url, window.location.origin) : undefined;
  } catch {
    // sem foto: badge da marca
  }
  return { title, icon, pessoal };
}

async function contactIdFromRow(
  row: Record<string, unknown>,
  conversationId: string | null,
): Promise<string | null> {
  if (typeof row.contact_id === "string") return row.contact_id;
  if (!conversationId) return null;
  // Mesmo motivo de `contatoDaRota`: pelo client do browser este select voltava
  // vazio SEM erro, e a mensagem ficava sem nome. A rota autentica no servidor.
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

/**
 * Esta pessoa deve ser avisada desta mensagem, e o que a bandeja do sistema
 * pode mostrar? A regra de quem recebe é a MESMA do push do servidor …
 */
async function decisaoDoAviso(
  conversationId: string | null,
): Promise<{ avisar: boolean; conteudo: ConteudoNaTelaBloqueada; canal: string }> {
  const semResposta = { avisar: true, conteudo: "oculto" as const, canal: "unknown" };
  if (!conversationId) return semResposta;
  try {
    const r = await fetch(`/api/v1/conversations/${conversationId}/aviso-de-mensagem`, {
      credentials: "include",
    });
    if (!r.ok) return semResposta;
    const json = (await r.json()) as {
      data?: { avisar?: unknown; conteudo?: unknown; canal?: unknown } | null;
    };
    const conteudo = conteudoNaTelaBloqueadaWriteSchema.safeParse(json.data?.conteudo);
    return {
      avisar: json.data?.avisar !== false,
      conteudo: conteudo.success ? conteudo.data : "oculto",
      canal: typeof json.data?.canal === "string" ? json.data.canal : "unknown",
    };
  } catch {
    return semResposta;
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
        // O acervo importado chega por INSERT nesta tabela igual a mensagem
        // nova (o push do servidor não sai — 0760 —, este aviso não passa pelo …
        metadata: row.metadata,
      })
    ) {
      return;
    }
    void (async () => {
      const { avisar, conteudo, canal } = await decisaoDoAviso(conversationId);
      if (!avisar) return;
      const contactId = await contactIdFromRow(row, conversationId);
      const bits = contactId
        ? await contactNotifyBits(contactId)
        : { title: "New message" as const, icon: undefined, pessoal: false };
      // Pessoal não avisa (spec 21, caminho 1): nem toast, nem push de tela —
      // o choke é aqui, antes do `entregarAviso`; `emit`/`sounds` não mudam.
      if (bits.pessoal) return;
      const { body, corpoSemPrevia } = corpoDoAvisoDeMensagem(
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
        corpoSemPrevia,
        canal,
        conteudo,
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
