"use client";

import { useCallback, useEffect, useRef } from "react";

import { useActiveOrg, useUser } from "@/hooks/auth/AuthProvider";
import {
  avisosDoBanco,
  avisosDoNegocio,
  carimboDaTransacao,
  estadoDoAntigo,
  estadoDoNovo,
  type AvisoDeNegocio,
  type EstadoVisto,
} from "./aviso-de-negocio";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { entregarAviso } from "@/lib/notifications/deliver";
import { mencaoAtingeUsuario, textoLegivelDeMencao } from "@/lib/notifications/mentions";
import {
  limparMencoesDaLista,
  marcarConversaMencionada,
} from "@/lib/notifications/mencao-na-lista";
import { buscaEventosDoNegocio } from "./eventos-do-negocio";

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function sides(payload: unknown): {
  novo: Record<string, unknown> | null;
  antigo: Record<string, unknown> | null;
} {
  if (!payload || typeof payload !== "object") return { novo: null, antigo: null };
  const p = payload as { new?: unknown; old?: unknown; payload?: { new?: unknown; old?: unknown } };
  const newRaw = p.new ?? p.payload?.new;
  const oldRaw = p.old ?? p.payload?.old;
  return {
    novo: newRaw && typeof newRaw === "object" && !Array.isArray(newRaw) ? (newRaw as Record<string, unknown>) : null,
    antigo:
      oldRaw && typeof oldRaw === "object" && !Array.isArray(oldRaw)
        ? (oldRaw as Record<string, unknown>)
        : null,
  };
}

const NOTICE_TITLE: Record<AvisoDeNegocio, string> = {
  lead_assigned: "Lead assigned to you",
  lead_won: "Lead won",
  lead_lost: "Lead lost",
};

export function useCrmAlerts(): void {
  const orgId = useActiveOrg()?.orgId ?? null;
  const user = useUser();
  const memories = useRef(new Map<string, { estado: EstadoVisto; vigenciaDoDono: symbol }>());
  const context = useRef({ orgId, userId: user.id, ativo: false });
  useEffect(() => {
    const generation = { orgId, userId: user.id, ativo: orgId !== null };
    context.current = generation;
    memories.current.clear();
    limparMencoesDaLista();
    return () => { generation.ativo = false; };
  }, [orgId, user.id]);

  const deliver = useCallback(
    (leadId: string, notices: AvisoDeNegocio[], title: string, pipelineId: string | null) => {
      const href = pipelineId ? `/app/pipelines/${pipelineId}` : "/app/kanban";
      for (const notice of notices) {
        entregarAviso({
          category: notice,
          kind: notice,
          title: NOTICE_TITLE[notice],
          body: title,
          corpoSemPrevia: title,
          tag: leadId,
          href,
        });
      }
    },
    [],
  );

  const onLead = useCallback(
    (payload: unknown) => {
      const generation = context.current;
      if (!generation.ativo || generation.orgId !== orgId || generation.userId !== user.id) return;
      const { novo: newValue, antigo: old } = sides(payload);
      if (!newValue) return;
      const leadId = str(newValue.id);
      if (!leadId) return;

      const memory = memories.current.get(leadId);
      const previous = memory?.estado ?? estadoDoAntigo(old);
      const state = estadoDoNovo(newValue);
      const ownerValidity = memory && memory.estado.owner_user_id === state.owner_user_id
        ? memory.vigenciaDoDono : Symbol();
      memories.current.set(leadId, { estado: state, vigenciaDoDono: ownerValidity });

      const title = str(newValue.title) || "Lead";
      const pipelineId = str(newValue.pipeline_id);
      const timestamp = carimboDaTransacao(newValue.updated_at);

      const notices = avisosDoNegocio(previous, state, user.id);
      if (notices.length > 0) {
        deliver(leadId, notices, title, pipelineId);
        return;
      }

      if (previous !== null || !timestamp || !orgId) return;
      if (state.owner_user_id !== user.id) return;
      void buscaEventosDoNegocio(leadId).then((events) => {
        if (!generation.ativo || context.current !== generation) return;
        const current = memories.current.get(leadId);
        if (!current || current.vigenciaDoDono !== ownerValidity || current.estado.owner_user_id !== user.id) return;
        const fromDatabase = avisosDoBanco({
          organizationId: orgId,
          leadId,
          carimboDoUpdate: timestamp,
          eventos: events,
          novo: state,
          userId: user.id,
        });
        if (fromDatabase.length > 0) deliver(leadId, fromDatabase, title, pipelineId);
      });
    },
    [user.id, orgId, deliver],
  );

  const onNote = useCallback(
    (payload: unknown) => {
      const { novo: newValue } = sides(payload);
      if (!newValue) return;
      const author = str(newValue.created_by_user_id);
      if (author === user.id) return;
      const body = str(newValue.body) ?? "";
      if (
        !mencaoAtingeUsuario(body, {
          id: user.id,
          email: user.email,
          full_name: user.full_name,
        })
      ) {
        return;
      }
      const conversationId = str(newValue.conversation_id);
      if (conversationId) marcarConversaMencionada(conversationId);
      entregarAviso({
        category: "mention",
        kind: "mention",
        title: "You were mentioned",
        body: textoLegivelDeMencao(body),
        tag: conversationId ?? undefined,
        href: conversationId ? `/app/inbox?id=${conversationId}` : "/app/inbox",
      });
    },
    [user.id, user.email, user.full_name],
  );

  useRealtimeChannel({
    name: orgId ? `alerts-leads-${orgId}` : "alerts-leads-disabled",
    postgresChanges: orgId
      ? {
          event: "UPDATE",
          schema: "public",
          table: "crm_leads",
          filter: `organization_id=eq.${orgId}`,
        }
      : undefined,
    onChange: onLead,
    enabled: !!orgId,
  });

  useRealtimeChannel({
    name: orgId ? `alerts-notes-${orgId}` : "alerts-notes-disabled",
    postgresChanges: orgId
      ? {
          event: "INSERT",
          schema: "public",
          table: "conversation_notes",
          filter: `organization_id=eq.${orgId}`,
        }
      : undefined,
    onChange: onNote,
    enabled: !!orgId,
  });
}
