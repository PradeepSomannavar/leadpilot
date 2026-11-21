"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import { useRefetchDeSeguranca, type RefetchDeSeguranca } from "@/hooks/realtime/useRefetchDeSeguranca";
import type { TimelineItemView } from "@/lib/types/contacts";

/** A timeline do dossiê, viva. */
export interface TimelineAoVivo {
  itens: TimelineItemView[];
  isLoading: boolean;
  isError: boolean;
  /** Ids que chegaram por realtime NESTE mount. */
  chegouAoVivo: Set<string>;
  realtimeStatus: string;
  /** A rede que cura a perda e denuncia a falha — ver o hook. */
  seguranca: RefetchDeSeguranca;
}

async function fetchTimeline(leadId: string): Promise<TimelineItemView[]> {
  const res = await apiClient.get<{ data: TimelineItemView[] }>(
    `/api/v1/leads/${leadId}/timeline`,
  );
  if (res && typeof res === "object" && "data" in res) {
    return (res as { data: TimelineItemView[] }).data;
  }
  return res as unknown as TimelineItemView[];
}

/** O id da atividade dentro do payload do postgres_changes. */
function idDoEvento(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { new?: { id?: unknown } };
  return typeof p.new?.id === "string" ? p.new.id : null;
}

export function useLeadTimeline(
  leadId: string | null,
  contactId: string | null,
): TimelineAoVivo {
  const qc = useQueryClient();
  const queryKey = ["timeline", leadId] as const;
  const [chegouAoVivo, setChegouAoVivo] = useState<Set<string>>(new Set());
  // `useRef` para o Set não virar dependência do callback e o canal não
  // re-assinar a cada evento — re-assinar perderia eventos na janela.
  const recebidos = useRef<Set<string>>(new Set());

  const query = useQuery({
    queryKey,
    queryFn: () => fetchTimeline(leadId as string),
    enabled: !!leadId,
  });

  const onChange = useCallback(
    (payload: unknown) => {
      qc.invalidateQueries({ queryKey });
      const id = idDoEvento(payload);
      if (!id || recebidos.current.has(id)) return;
      recebidos.current.add(id);
      setChegouAoVivo(new Set(recebidos.current));
    },
    [qc, queryKey],
  );

  // O EIXO É O LEAD, e o comentário anterior aqui dizia o contrário com um
  // argumento bom — o que é pior que não ter comentário, porque faz o próximo …
  const { status, ultimaEntrega } = useRealtimeChannel({
    name: leadId ? `timeline-${leadId}` : "timeline-disabled",
    postgresChanges: leadId
      ? {
          event: "INSERT",
          schema: "public",
          table: "crm_lead_activities",
          filter: `lead_id=eq.${leadId}`,
        }
      : undefined,
    onChange,
    enabled: !!leadId,
  });
  void contactId; // a rota usa; o canal não consegue (filtro simples).

  // A REDE, aqui pelo mesmo motivo do board e com um agravante: o dossiê está
  // INTEIRAMENTE quebrado quando a entrega morre — a timeline nunca recupera …
  const seguranca = useRefetchDeSeguranca<TimelineItemView[]>({
    queryKey,
    assinatura: (d) => `${d?.length ?? 0}:${d?.[0]?.id ?? ""}`,
    ultimaEntrega,
    enabled: !!leadId,
  });

  return {
    itens: query.data ?? [],
    isLoading: query.isLoading,
    isError: query.isError,
    chegouAoVivo,
    realtimeStatus: status,
    seguranca,
  };
}
