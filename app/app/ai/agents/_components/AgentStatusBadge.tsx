"use client";
import { Badge } from "@/components/ui/badge";
import { estadoDoAgente } from "@/lib/ai/agents/no-ar";
import type { AgentRow } from "@/hooks/ai/useAgent";
import { useT } from "@/hooks/i18n/useT";

export type AgentStatus = "published" | "draft" | "paused" | "archived" | "invalid";

/** "Publicado" tem que significar "está no ar", e quem decide isso é o runtime. */
export function deriveAgentStatus(agent: AgentRow): AgentStatus {
  // `AgentRow` traz `paused_at` como opcional (o tipo vem da linha do banco),
  // e `FatosDoAgente` o exige justamente para que consulta sem a coluna não …
  switch (estadoDoAgente({ ...agent, paused_at: agent.paused_at ?? null })) {
    case "arquivado":
      return "archived";
    case "no_ar":
    case "no_ar_legado":
      return "published";
    case "parado":
      return "draft";
  }
}

const LABEL: Record<AgentStatus, string> = {
  published: "Published",
  draft: "Draft",
  paused: "Paused",
  archived: "Archived",
  invalid: "Invalid",
};

const VARIANT: Record<AgentStatus, "default" | "secondary" | "outline" | "destructive"> = {
  published: "default",
  draft: "secondary",
  paused: "outline",
  archived: "outline",
  invalid: "destructive",
};

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  const t = useT();
  return (
    <Badge variant={VARIANT[status]} aria-label={`status: ${t(LABEL[status])}`}>
      {t(LABEL[status])}
    </Badge>
  );
}
