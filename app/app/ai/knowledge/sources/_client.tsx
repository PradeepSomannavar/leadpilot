"use client";

import { useT } from "@/hooks/i18n/useT";
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useRealtimeChannel } from "@/hooks/realtime/useRealtimeChannel";
import {
  credentialQueryKey,
  sourcesQueryKey,
  useArchiveSource,
  useKeyState,
  useKnowledgeSources,
  useReindexAll,
  useReindexSource,
  type SourceRow,
} from "@/hooks/ai/useKnowledgeSources";
import { KnowledgeSourceCard } from "@/components/ai/KnowledgeSourceCard";
import { NewMaterialDialog } from "@/components/ai/NovoMaterialDialog";
import {
  KnowledgeKey,
  type KeyState,
} from "@/components/ai/ChaveDeConhecimento";
import { KnowledgeBaseStatus } from "@/components/ai/StatusDaBase";
import type { AgentUsingKnowledge } from "@/lib/ai/knowledge/agentes-que-usam";

export type { AgentUsingKnowledge };

interface Props {
  initialSources: SourceRow[];
  initialChave: KeyState;
  agentes: AgentUsingKnowledge[];
}

export function KnowledgeCollectionClient({ initialSources, initialChave: initialKey, agentes: agentList }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const [isNewDialogOpen, setIsNewDialogOpen] = useState(false);

  const { data: sources } = useKnowledgeSources({ initialData: initialSources });
  const { data: sourceCacheKey } = useKeyState(initialKey);
  const reindex = useReindexSource();
  const reindexAll = useReindexAll();
  const archive = useArchiveSource();

  const reload = useCallback(() => {
    qc.invalidateQueries({ queryKey: sourcesQueryKey() });
    qc.invalidateQueries({ queryKey: credentialQueryKey() });
  }, [qc]);

  // Use the shared hook: bare `.channel()` subscribes as ANONYMOUS (the session cookie
  // is httpOnly), gets "ok", and never delivers.
  useRealtimeChannel({
    name: "acervo-de-conhecimento",
    postgresChanges: { event: "*", schema: "public", table: "ai_knowledge_sources" },
    onChange: reload,
  });

  const list = (sources ?? []).filter((s) => s.status !== "archived");
  const archived = (sources ?? []).filter((s) => s.status === "archived");
  const currentState = sourceCacheKey ?? initialKey;

  function usedBy(sourceId: string): string[] {
    return agentList.filter((a) => a.materiais.includes(sourceId)).map((a) => a.nome);
  }

  return (
    <div className="space-y-5">
      <KnowledgeKey estado={currentState} onChaveCadastrada={reload} />
      <KnowledgeBaseStatus materiais={list} podeIndexar={currentState.pode_indexar} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          {list.length === 0
            ? t("No material yet.")
            : `${list.length} ${list.length === 1 ? t("material") : t("materials")} ${t("in the library.")}`}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {list.length > 0 ? (
            <Button
              variant="outline"
              onClick={() => reindexAll.mutate()}
              disabled={reindexAll.isPending || !currentState.pode_indexar}
              data-testid="acervo-reindexar-tudo"
            >
              <RefreshCw
                className={`mr-2 h-4 w-4 ${reindexAll.isPending ? "animate-spin" : ""}`}
                aria-hidden
              />
              {reindexAll.isPending ? t("Preparing…") : t("Prepare everything again")}
            </Button>
          ) : null}
          <Button onClick={() => setIsNewDialogOpen(true)} data-testid="acervo-adicionar">
            <Plus className="mr-2 h-4 w-4" aria-hidden />
            {t("Add material")}
          </Button>
        </div>
      </div>

      <NewMaterialDialog
        aberto={isNewDialogOpen}
        onFechar={() => setIsNewDialogOpen(false)}
        onCriado={reload}
        podeIndexar={currentState.pode_indexar}
      />

      {list.length === 0 ? (
        <div
          className="rounded-lg border border-dashed border-border p-8 text-center"
          data-testid="acervo-vazio"
        >
          <p className="text-sm font-medium">{t("The agent doesn't know your business yet")}</p>
          <p className="mx-auto mt-1 max-w-prose text-sm text-text-muted">
            {t(
              "Start with what it will need most: the questions that keep coming up, and the policy you explain most. It will start checking this before answering, instead of improvising.",
            )}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {/* LINK every card to the material itself. This is what the team needed
              to avoid using an external system to look up information
              already stored here. */}
          {list.map((s) => (
            <KnowledgeSourceCard
              key={s.id}
              source={s}
              usadoPor={usedBy(s.id)}
              href={`/app/ai/knowledge/sources/${s.id}`}
              isReindexing={reindex.isPending && reindex.variables === s.id}
              onReindex={() => reindex.mutate(s.id)}
              onArquivar={() => archive.mutate(s.id)}
              onMudou={reload}
            />
          ))}
        </div>
      )}

      {archived.length > 0 ? (
        <details className="rounded-lg border border-border p-4" data-testid="acervo-arquivados">
          <summary className="cursor-pointer text-sm font-medium">
            {archived.length}{" "}
            {archived.length === 1 ? t("archived") : t("archived")}
          </summary>
          <p className="mt-2 text-xs text-text-muted">
            {t(
              "Archived material isn't checked by any assistant, and it isn't deleted — the history of what the agent already knew keeps existing.",
            )}
          </p>
          <ul className="mt-3 space-y-1 text-sm">
            {archived.map((s) => (
              <li key={s.id} className="text-text-muted">
                {s.name}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
