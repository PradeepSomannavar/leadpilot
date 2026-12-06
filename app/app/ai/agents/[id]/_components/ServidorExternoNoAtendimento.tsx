"use client";

/**
 * The "external tool server in customer service" card (#2147, option A) —
 * and, since #3586, the per-tool SELECTION as well (item 6 of the same design).
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  listarFerramentasMcpExternas,
  type OpcaoRemotaParaOEditor,
  type ResultadoDaListagem,
} from "@/app/actions/settings/listarFerramentasMcpExternas";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  deselectRemoteTool,
  remoteToolMark,
  selectRemoteTool,
  removeOrphanedRemoteTools,
  orphanedRemoteTools,
} from "@/lib/mcp/servidor-externo/escolha-do-editor";
import { remoteChoices, type RemoteMark } from "@/lib/mcp/servidor-externo/ids";
import { TOOLS_PER_AGENT_CAP } from "@/lib/mcp/tools/selecao-por-pacote";

interface Props {
  agentId: string;
  /** `ai_agents.config.mcp_externo_no_atendimento` as stored in the database (may be undefined). */
  inicial: unknown;
  /** The `tool_ids` of the version being edited — where the SELECTION lives (item 6). */
  toolIds: readonly string[];
  onChangeToolIds: (ids: string[]) => void;
  disabled?: boolean;
}

/** The message for each action rejection, in Portuguese (the key is the text). */
const REJECTION_MESSAGE: Record<
  Extract<ResultadoDaListagem, { ok: false }>["error"],
  string
> = {
  unauthenticated: "Your session expired. Sign in again to continue.",
  forbidden_role: "Only the installation owner sees the external server's tools.",
  forbidden_tenant: "Could not identify the active company for this session.",
  mfa_required: "This action requires two-step verification.",
  upstream_unavailable: "Couldn't reach the server.",
  sem_servidor:
    "No external server responded. Check the address and key in Settings › External MCP server.",
};

export function ServidorExternoNoAtendimento({
  agentId,
  inicial: initialValue,
  toolIds,
  onChangeToolIds,
  disabled,
}: Props) {
  const t = useT();
  const [enabled, setEnabled] = useState<boolean>(initialValue === true);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  /** What the server announced — `null` before the first successful listing. */
  const [tools, setTools] = useState<readonly OpcaoRemotaParaOEditor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Limit rejection — the entire `tool_ids` array counts toward the Zod limit. */
  const [recusa, setRecusa] = useState<string | null>(null);

  const selectedItems = remoteChoices(toolIds);
  const anunciadas = tools?.map((f) => f.nome) ?? [];
  // An item is known to be orphaned only when the list is available: an offline server does not
  // turn a saved choice into an orphan, which prevents accidentally deleting an existing choice.
  const orfas = tools === null ? [] : orphanedRemoteTools(toolIds, anunciadas);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await listarFerramentasMcpExternas();
      if (!r.ok) {
  // Neither `setFerramentas([])` nor `onChangeToolIds`: the list did not arrive, and
  // the saved choices remain in effect.
        setTools(null);
        setError(t(REJECTION_MESSAGE[r.error]));
        return;
      }
      setTools(r.ferramentas);
    } catch {
      setTools(null);
      setError(t("Couldn't reach the server."));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // List only when the switch is on. When off, do not make a network request: the card
  // for an agent without this option enabled remains as it was before #3586.
  useEffect(() => {
    if (enabled && tools === null && !loading && error === null) void load();
  }, [enabled, tools, loading, error, load]);

  async function toggle(value: boolean) {
    const previous = enabled;
    setEnabled(value);
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { mcp_externo_no_atendimento: value },
      });
      toast.success(
        value
          ? t("External tool server turned on for customer service.")
          : t("External tool server turned off for customer service."),
      );
    } catch (err) {
      setEnabled(previous);
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  function toggleTool(option: OpcaoRemotaParaOEditor, checked: boolean) {
    setRecusa(null);
    if (!checked) {
      onChangeToolIds(deselectRemoteTool(toolIds, option.nome));
      return;
    }
    if (toolIds.length >= TOOLS_PER_AGENT_CAP) {
      setRecusa(
        `${t("You've already turned on")} ${TOOLS_PER_AGENT_CAP} ${t(
          "capabilities. Turn one off before turning on another.",
        )}`,
      );
      return;
    }
  // The marker starts CHECKED: see the header — the server declaration enables the
  // `read` option; it does not select it.
    onChangeToolIds(selectRemoteTool(toolIds, option.nome, "escrita"));
  }

  function changeMarker(option: OpcaoRemotaParaOEditor, marker: RemoteMark) {
    onChangeToolIds(selectRemoteTool(toolIds, option.nome, marker));
  }

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Switch
          id="mcp_externo_no_atendimento"
          checked={enabled}
          onCheckedChange={toggle}
          disabled={disabled || saving}
        />
        <Label htmlFor="mcp_externo_no_atendimento">
          {t("Use the external tool server during customer service")}
        </Label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "The server receives the identity of the customer in the conversation and must filter the data by it.",
        )}
      </p>

      {enabled ? (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-medium">{t("Tools from this server")}</h4>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={disabled || loading}
              data-testid="recarregar-ferramentas"
            >
              {loading ? t("Checking…") : t("Reload the list")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t(
              "Check what this agent can use. The read or write mark is yours: the server may declare read, but you decide.",
            )}
          </p>
          <p data-testid="aviso-escrita-na-conversa" className="text-xs text-muted-foreground">
            {t(
              "A tool marked as write doesn't run during the conversation with the customer: for queries, choose Read.",
            )}
          </p>

          {error ? (
            <p
              role="alert"
              data-testid="erro-do-servidor"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            >
              {error}{" "}
              <span data-testid="erro-preserva-o-salvo">
                {t("Tools already checked in this version stay as they are.")}
              </span>
            </p>
          ) : null}

          {loading && tools === null ? (
            <p className="text-sm text-muted-foreground">
              {t("Querying the server's tools…")}
            </p>
          ) : null}

          {recusa ? (
            <p
              role="alert"
              data-testid="recusa-teto"
              className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
            >
              {recusa}
            </p>
          ) : null}

          {tools !== null && tools.length === 0 ? (
            <p data-testid="servidor-sem-ferramentas" className="text-sm text-muted-foreground">
              {t("The server did not announce any tools.")}
            </p>
          ) : null}

          {tools !== null && tools.length > 0 ? (
            <ul data-testid="ferramentas-do-servidor" className="flex flex-col gap-1">
              {tools.map((option) => {
                const marker = remoteToolMark(toolIds, option.nome);
                return (
                  <li
                    key={option.nome}
                    data-testid={`ferramenta-${option.nome}`}
                    data-marcada={marker === null ? "nao" : "sim"}
                    className="flex flex-wrap items-start gap-3 rounded-md border border-border px-3 py-2"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                      data-testid={`marcar-${option.nome}`}
                      checked={marker !== null}
                      onChange={(e) => toggleTool(option, e.target.checked)}
                      disabled={disabled}
                      aria-label={option.nome}
                    />
                    <span className="flex-1 space-y-1">
                      <code className="block font-medium">{option.nome}</code>
                      {option.descricao ? (
  // Description comes from the REMOTE SERVER: third-party data, not
  // product copy — so it does not go through `t()`.
                        <span className="block text-xs text-muted-foreground">
                          {option.descricao}
                        </span>
                      ) : null}
                    </span>
                    {marker !== null ? (
                      <select
                        data-testid={`marca-${option.nome}`}
                        aria-label={`${t("Mark for this tool")}: ${option.nome}`}
                        value={marker}
                        onChange={(e) => changeMarker(option, e.target.value as RemoteMark)}
                        disabled={disabled}
                        className="rounded-md border border-border bg-background px-2 py-1 text-xs"
                      >
                        {/*
                          `leitura` appears only for tools whose server
                          DECLARED `readOnlyHint` — the runtime requires both
                          halves, and the action does not generate the id without that declaration.
                          The administrator still decides whether to select
                          read access.
                        */}
                        {option.declaradaLeitura ? (
                          <option value="leitura">{t("Read")}</option>
                        ) : null}
                        <option value="escrita">{t("Write")}</option>
                      </select>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}

          {orfas.length > 0 ? (
            <div
              data-testid="remotas-orfas"
              className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400"
            >
              <p>
                {t("The server no longer announces these checked tools")}:{" "}
                <code>{orfas.map((o) => o.nome).join(", ")}</code>.{" "}
                {t("They stay in the version, but the agent can't use them.")}
              </p>
              <button
                type="button"
                data-testid="remover-remotas-orfas"
                disabled={disabled}
                onClick={() => onChangeToolIds(removeOrphanedRemoteTools(toolIds, anunciadas))}
                className="font-medium underline underline-offset-4 disabled:opacity-50"
              >
                {t("Remove these tools from the version")}
              </button>
            </div>
          ) : null}
        </div>
      ) : selectedItems.length > 0 ? (
        <p
          data-testid="remotas-salvas-com-opcao-desligada"
          className="text-xs text-muted-foreground"
        >
          {selectedItems.length === 1
            ? t("A tool from the external server is still checked in this version.")
            : `${selectedItems.length} ${t(
                "tools from the external server are still checked in this version.",
              )}`}{" "}
          {t("Without this option, they don't join conversational support.")}
        </p>
      ) : null}
    </Card>
  );
}
