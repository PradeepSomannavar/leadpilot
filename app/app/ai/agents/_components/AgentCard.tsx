"use client";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import type { AgentRow } from "@/hooks/ai/useAgent";
import { AgentStatusBadge, deriveAgentStatus } from "./AgentStatusBadge";
import { AgentRowMenu } from "./AgentRowMenu";

interface Props {
  agent: AgentRow;
  canWrite: boolean;
}

/** The model row, indicating what is CURRENTLY ACTIVE. */
/** WHERE the row above came from — so the screen can explain it to the viewer. */
export function templateSource(agent: AgentRow): "versao_publicada" | "cadastro" {
  return agent.versao_publicada?.model ? "versao_publicada" : "cadastro";
}

export function activeTemplate(agent: AgentRow): string {
  const publishedVersion = agent.versao_publicada;
  if (publishedVersion?.model) {
    return publishedVersion.provider ? `${publishedVersion.provider} · ${publishedVersion.model}` : publishedVersion.model;
  }
  const registry = agent.model?.trim() ?? "";
  if (registry === "") return "—";
  if (!registry.includes("/")) return registry;
  const [provider, ...rest] = registry.split("/");
  return `${provider} · ${rest.join("/")}`;
}

export function AgentCard({ agent, canWrite }: Props) {
  const t = useT();
  const status = deriveAgentStatus(agent);

  return (
    <Card className="flex h-full flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium" title={agent.name}>
            {agent.name}
          </h3>
          <p
            className="truncate text-xs text-muted-foreground"
            title={
              templateSource(agent) === "versao_publicada"
                ? t("Model of the published version — this is what serves the client.")
                : t("Model of the record; no published version yet.")
            }
          >
            {activeTemplate(agent)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {agent.is_default && (
            <Badge variant="secondary" className="text-xs">
              {t("default")}
            </Badge>
          )}
          <AgentStatusBadge status={status} />
          {canWrite && <AgentRowMenu agent={agent} />}
        </div>
      </div>
      {agent.description && (
        <p className="line-clamp-2 text-xs text-muted-foreground">{agent.description}</p>
      )}
      <dl className="grid grid-cols-2 gap-2 pt-1 text-xs">
        <div>
          <dt className="text-muted-foreground">{t("Type")}</dt>
          <dd className="font-mono">{agent.kind ?? "rag_bot"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t("Priority")}</dt>
          <dd className="font-mono">{agent.priority ?? "—"}</dd>
        </div>
      </dl>
      <div className="mt-auto pt-2">
        <Link href={`/app/ai/agents/${agent.id}`}>
          <Button variant="outline" size="sm" className="w-full">
            {canWrite ? t("Edit") : t("View")}
          </Button>
        </Link>
      </div>
    </Card>
  );
}
