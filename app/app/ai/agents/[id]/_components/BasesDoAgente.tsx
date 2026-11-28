"use client";

/** WHAT THIS ASSISTANT CONSULTS BEFORE RESPONDING (0181). */
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  lerModoDeConhecimento,
  type ModoDeConhecimento,
} from "@/lib/agent-engine/agent/modo-de-conhecimento";

export interface MaterialDoAcervo {
  id: string;
  name: string;
  source_type: string;
  chunks_count: number;
  last_index_status: string | null;
  /** `false` = archived in the knowledge collection. */
  is_active?: boolean;
}

interface Props {
  materiais: MaterialDoAcervo[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  /**
   * `ai_agents.config.knowledge_mode` as stored in the database (#4358) — the SAME
   * engine read (`lerModoDeConhecimento`), so the screen does not invent a …
   */
  modoInicial?: unknown;
  /**
   * Agent ID. The mode lives in the AGENT's `config`, not the version, so it is
   * saved with an immediate PATCH (like the sentiment threshold and external server) …
   */
  agentId?: string;
}

export function BasesDoAgente({
  materiais,
  value,
  onChange,
  disabled = false,
  modoInicial: initialMode,
  agentId,
}: Props) {
  const t = useT();
  const checkedItems = new Set(value);
  const [modo, setModo] = React.useState<ModoDeConhecimento>(() =>
    lerModoDeConhecimento({ knowledge_mode: initialMode }),
  );
  const [savingMode, setSavingMode] = React.useState(false);

  /**
   * Changes the mode and saves it to the agent config. Optimistic by design: the
   * explanation for the selected mode appears immediately.
   */
  async function changeMode(nextItems: ModoDeConhecimento): Promise<void> {
    if (nextItems === modo || !agentId) return;
    const previous = modo;
    setModo(nextItems);
    setSavingMode(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { knowledge_mode: nextItems },
      });
      toast.success(t("Lookup mode saved — it applies from the next message on."));
    } catch (err) {
      setModo(previous);
      showApiError(err);
    } finally {
      setSavingMode(false);
    }
  }

  function toggle(id: string, marcado: boolean): void {
    const nextItems = new Set(checkedItems);
    if (marcado) nextItems.add(id);
    else nextItems.delete(id);
    onChange([...nextItems]);
  }

// An archived item appears in the list only when CHECKED — that gives the owner the
// checkbox to uncheck it. An archived, unchecked item stays out:
  const visibleItems = materiais.filter((m) => m.is_active !== false || checkedItems.has(m.id));
// The LIVE collection is the basis for notices and counts: an archived item must not
// become "material this assistant stopped reading" or appear in "not yet …
  const activeItems = materiais.filter((m) => m.is_active !== false);
  const checkedArchivedItems = visibleItems.filter((m) => m.is_active === false);
  const unpreparedItems = activeItems.filter((m) => checkedItems.has(m.id) && (m.chunks_count ?? 0) === 0);
  const allExternalMaterials = activeItems.length > 0 && value.length === 0;

  function uncheckArchived(): void {
    const archivedItems = new Set(checkedArchivedItems.map((m) => m.id));
    onChange(value.filter((id) => !archivedItems.has(id)));
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="text-sm font-medium">{t("What it checks before answering")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Select the material from your business that this assistant can read. Who decides, on every message, is the model: it may answer without checking anything. To require the lookup, say in its instructions that it must check the material before answering.",
          )}
        </p>
      </div>

      {/* How the turn reads this material (#4358). The field had existed in
          configuration since 1.104.0 without a UI entry point; without this,
          editing JSON was the only way to leave `busca`. */}
      {agentId ? (
        <div
          className="space-y-2 border-t border-border pt-3"
          data-testid="modo-de-conhecimento-secao"
        >
          <div className="space-y-1">
            <Label htmlFor="knowledge_mode">{t("How it reads that material")}</Label>
            <select
              id="knowledge_mode"
              data-testid="modo-de-conhecimento"
              value={modo}
              onChange={(e) => void changeMode(e.target.value as ModoDeConhecimento)}
              disabled={disabled || savingMode}
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="busca">{t("Search by topic")}</option>
              <option value="leitura_direta">{t("Direct reading")}</option>
            </select>
          </div>
          <p
            data-testid="modo-de-conhecimento-explicacao"
            className="text-xs text-muted-foreground"
          >
            {modo === "leitura_direta"
              ? t(
                  "The list of materials (name and summary) goes into the context of every message, with no call from the model; it opens the whole material when needed. It does not use a vector search service — only the same key as the conversation model. With no material selected, it falls back to search by topic on its own.",
                )
              : t(
                  "The agent gets the search tool and decides, on every message, whether to use it. It may answer without checking anything — the agent's instructions are the place to require the lookup.",
                )}
          </p>
        </div>
      ) : null}

      {visibleItems.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="agente-sem-acervo">
          {t("You haven't registered any material yet.")}{" "}
          <Link
            href="/app/ai/knowledge/sources"
            className="font-medium text-foreground underline underline-offset-4"
          >
            {t("Start with what it will need most")}
          </Link>{" "}
          {t("— the questions that keep coming up, and the policy you explain most.")}
        </p>
      ) : (
        <div className="space-y-2" data-testid="agente-bases">
          {visibleItems.map((m) => (
            <div key={m.id} className="flex items-center gap-2">
              {/* Native `input`, like ToolPicker and FunisDoAgente alongside it:
                  the repository has no checkbox component, and adding one just for
                  this section would give the same control two appearances on the
                  SAME page. */}
              <input
                id={`base-${m.id}`}
                data-testid={`base-${m.id}`}
                type="checkbox"
                className="h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                checked={checkedItems.has(m.id)}
                onChange={(e) => toggle(m.id, e.target.checked)}
                disabled={disabled}
                aria-label={m.name}
              />
              <Label htmlFor={`base-${m.id}`} className="text-sm font-normal">
                {m.name}
                {/* Singular and plural use separate KEYS rather than an appended
                    suffix: Portuguese pluralizes "trecho" with +s, while
                    Spanish uses the complete forms "fragmento"/"fragmentos", which
                    a trailing `${…}s` cannot express. */}
                <span className="ml-2 text-xs text-muted-foreground">
                  {(m.chunks_count ?? 0) > 0
                    ? `${m.chunks_count} ${m.chunks_count === 1 ? t("snippet") : t("snippets")}`
                    : t("not prepared yet")}
                </span>
                {m.is_active === false ? (
                  <span
                    data-testid={`base-${m.id}-arquivado`}
                    className="ml-2 text-xs font-medium text-warning-fg"
                  >
                    {t("archived in the library")}
                  </span>
                ) : null}
              </Label>
            </div>
          ))}
        </div>
      )}

      {value.length === 0 && visibleItems.length > 0 ? (
        <p data-testid="agente-sem-base-marcada" className="text-xs text-muted-foreground">
          {t(
            "With no material selected, it chats normally — but answers only with what the model already knows, and the search tool doesn't even enter its conversation.",
          )}
        </p>
      ) : null}

      {allExternalMaterials ? (
        <p data-testid="agente-acervo-de-fora" className="text-xs text-warning-fg">
          {t("You have")} {activeItems.length} {activeItems.length === 1 ? t("material") : t("materials")}{" "}
          {t(
            "in the library, and this assistant doesn't read any of them. It will answer off the cuff about topics that are already written down.",
          )}
        </p>
      ) : null}

      {checkedArchivedItems.length > 0 ? (
        <p data-testid="agente-base-arquivada-marcada" className="text-xs text-warning-fg">
          {checkedArchivedItems.length === 1
            ? t("A material marked here was archived in the library — the agent no longer reads it.")
            : t(
                "Materials marked here were archived in the library — the agent no longer reads them.",
              )}{" "}
          <button
            type="button"
            data-testid="agente-base-arquivada-desmarcar"
            className="font-medium text-foreground underline underline-offset-4"
            onClick={uncheckArchived}
            disabled={disabled}
          >
            {t("Uncheck to save again.")}
          </button>
        </p>
      ) : null}

      {unpreparedItems.length > 0 ? (
        <p data-testid="agente-base-sem-preparo" className="text-xs text-warning-fg">
          {unpreparedItems.length === 1
            ? `"${unpreparedItems[0]?.name}" ${t("it's marked but hasn't been prepared yet — the agent won't find anything in it.")}`
            : `${unpreparedItems.length} ${t("marked materials haven't been prepared yet — the agent won't find anything in them.")}`}{" "}
          <Link
            href="/app/ai/knowledge/sources"
            className="font-medium text-foreground underline underline-offset-4"
          >
            {t("View the library")}
          </Link>
        </p>
      ) : null}
    </Card>
  );
}
