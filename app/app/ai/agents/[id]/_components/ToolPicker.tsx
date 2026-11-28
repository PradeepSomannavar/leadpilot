"use client";
/**
 * What the agent can do — in the language of someone hiring an agent, not the language of
 * someone building one.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import {
  PACOTES,
  riscoMeta,
  type ToolBundle,
  type ToolRisk,
} from "@/lib/mcp/tools/pacotes";
import {
  TETO_TOOLS_POR_AGENTE,
  capacidadesAutomaticasDoPacote,
  capacidadesCriticasDoPacote,
  desligarPacote,
  estadoDoPacote,
  ligarPacote,
  vagasExigidasPeloPacote,
  textoDaContagem,
  vagasRestantes,
  type CapacidadeSelecionavel,
} from "@/lib/mcp/tools/selecao-por-pacote";
// An external MCP server tool ID (`mcp_externo:*`, #3586) is not a
// capability in this catalog — it is selected in the external server card, and this …
import { ehToolIdRemoto } from "@/lib/mcp/servidor-externo/ids";

/** What the `/api/v1/mcp/tools` route serves (snake_case on the wire). */
export interface McpToolMeta extends CapacidadeSelecionavel {
  id: string;
  description: string;
  category: string;
  requires_role: string;
  requires_scope: string;
  rotulo: string;
  explicacao: string;
  o_que_toca: string;
  risco: ToolRisk;
  pacotes: ReadonlyArray<ToolBundle>;
/** `false` = harness capability: shown and explained, but cannot be selected. */
  marcavel: boolean;
  motivo_nao_marcavel: string | null;
}

interface Props {
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  /**
   * Capabilities this role does not receive at runtime, whether checked or not (e.g.:
   * `FORA_DO_OPERADOR`).
   */
  ocultar?: readonly string[];
}

interface ApiResponse {
  data: {
    tools: Array<Omit<McpToolMeta, "name">>;
/** Capabilities disabled by the ORGANIZATION (e.g. Proposals) — they are not orphans. */
    desligadas_pela_organizacao?: string[];
  };
}

const ALL_PACKAGES: ReadonlyArray<ToolBundle> = PACOTES.map((p) => p.id);

const RISK_CLASS: Record<ToolRisk, string> = {
  seguro: "border-border/60 text-muted-foreground",
  atencao: "border-amber-500/40 text-amber-700 dark:text-amber-400",
  critico: "border-destructive/40 text-destructive",
};

function BadgeRisco({ risco }: { risco: ToolRisk }) {
  const t = useT();
  const meta = riscoMeta(risco);
  return (
    <Badge variant="outline" className={`text-[11px] ${RISK_CLASS[risco]}`} title={t(meta.explicacao)}>
      {t(meta.rotulo)}
    </Badge>
  );
}

/** Capability details — what it does, what it touches, and how much it can affect. */
function CapabilityCard({
  capacidade: capability,
  marcada: checked,
  bloqueada: blocked,
  onToggle,
  disabled,
  mostrarNomeTecnico: showTechnicalName,
}: {
  capacidade: McpToolMeta;
  marcada: boolean;
  bloqueada: boolean;
  onToggle: () => void;
  disabled?: boolean;
  mostrarNomeTecnico?: boolean;
}) {
  const t = useT();
  return (
    <label
      data-testid={`capacidade-${capability.name}`}
      data-marcada={checked ? "sim" : "nao"}
      data-risco={capability.risco}
      className={`flex cursor-pointer items-start gap-3 rounded-md p-2 hover:bg-muted/40 ${
        blocked ? "opacity-60" : ""
      }`}
    >
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 shrink-0 rounded-md border-border accent-primary"
        checked={checked}
        onChange={onToggle}
        disabled={disabled || (blocked && !checked)}
        aria-label={t(capability.rotulo)}
      />
      <span className="flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{t(capability.rotulo)}</span>
          <BadgeRisco risco={capability.risco} />
          <span className="text-xs text-muted-foreground">· {t(capability.o_que_toca)}</span>
        </span>
        <span className="block text-xs text-muted-foreground">{t(capability.explicacao)}</span>
        {capability.motivo_nao_marcavel ? (
          // The reason for discarding, ON SCREEN. Previously the owner checked it and the engine
// discarded them; the notice existed only in the worker log, which no one reads.
          <span
            data-testid={`motivo-nao-marcavel-${capability.name}`}
            className="block text-xs text-sky-700 dark:text-sky-400"
          >
            {t(capability.motivo_nao_marcavel)}
          </span>
        ) : null}
        {showTechnicalName ? (
          <code className="block font-mono text-[11px] text-muted-foreground">
            {capability.name}
          </code>
        ) : null}
      </span>
    </label>
  );
}

/** Limit rejection. `role="alert"` makes screen readers announce it immediately; */
function LimitNotice({ texto: text }: { texto: string }) {
  const ref = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [text]);
  return (
    <p
      ref={ref}
      role="alert"
      data-testid="aviso-teto"
      className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
    >
      {text}
    </p>
  );
}

/**
 * The capabilities catalog. Exported because the list it provides is the part of
 * the agent screen that grows the most after loading:
 */
export function useCatalogoDeFerramentas() {
  return useQuery({
    queryKey: ["mcp", "tools"],
    queryFn: async () => {
      const res = await apiClient.get<ApiResponse>("/api/v1/mcp/tools");
// `name` is the same as `id` — the selection rule uses `name`, while the wire uses `id`.
      return {
        tools: res.data.tools.map((t) => ({ ...t, name: t.id })) as McpToolMeta[],
        desligadas: res.data.desligadas_pela_organizacao ?? [],
      };
    },
    staleTime: 60_000,
  });
}

export function ToolPicker({ value: savedValue, onChange, disabled, ocultar: hide }: Props) {
  const t = useT();
  const value = React.useMemo(
    () => (hide === undefined ? savedValue : savedValue.filter((id) => !hide.includes(id))),
    [savedValue, hide],
  );
  const [advanced, setAdvanced] = React.useState(false);
// `pacote` says WHERE the rejection occurred. The notice used to appear only at the top of the selector,
// so someone clicking a package farther down (after scrolling) saw the switch …
  const [recusa, setRecusa] = React.useState<{ texto: string; pacote: ToolBundle | null } | null>(
    null,
  );

  const query = useCatalogoDeFerramentas();

  const catalogo = React.useMemo<McpToolMeta[]>(
    () => (query.data?.tools ?? []).filter((c) => !(hide ?? []).includes(c.name)),
    [query.data, hide],
  );
  const disabledByOrg = React.useMemo(
    () => new Set(query.data?.desligadas ?? []),
    [query.data],
  );
  const byName = React.useMemo(
    () => new Map(catalogo.map((c) => [c.name, c])),
    [catalogo],
  );

  const availableSlots = vagasRestantes(value);
  const full = availableSlots <= 0;

/** Saved IDs no longer offered by the server — hiding them would be misleading. */
  const orfas = value.filter(
    (id) => !ehToolIdRemoto(id) && !byName.has(id) && !disabledByOrg.has(id),
  );
  /** Tool selections from the EXTERNAL MCP SERVER (`mcp_externo:*`, #3586). */
  const remotas = value.filter((id) => ehToolIdRemoto(id));
/** Saved IDs for capabilities disabled by the organization — they take effect again when enabled. */
  const savedDisabledItems = value.filter((id) => disabledByOrg.has(id));

/** `vagasExigidas` is what DECIDES; by default it is the result size. */
  function applySelection(
    nextItems: string[],
    rejectionReason: string,
    requiredSlots = nextItems.length,
    toolBundle: ToolBundle | null = null,
  ) {
    if (requiredSlots > TETO_TOOLS_POR_AGENTE) {
      setRecusa({ texto: rejectionReason, pacote: toolBundle });
      return;
    }
    setRecusa(null);
    onChange(nextItems);
  }

  function togglePackage(toolBundle: ToolBundle, enable: boolean) {
    if (enable) {
      const nextItems = ligarPacote(value, catalogo, toolBundle);
// The excess also counts the package's CRITICAL capabilities (issue #162):
      const required = vagasExigidasPeloPacote(value, catalogo, toolBundle);
      const excedente = required - TETO_TOOLS_POR_AGENTE;
      applySelection(
        nextItems,
        `${t("Turning on this package would go over")} ${TETO_TOOLS_POR_AGENTE} ${t("capabilities (missing")} ${excedente} ${
          excedente === 1 ? t("slot") : t("slots")
        }${t("). Turn off a package you use less first.")}`,
        required,
        toolBundle,
      );
    } else {
      setRecusa(null);
      onChange(desligarPacote(value, catalogo, toolBundle, ALL_PACKAGES));
    }
  }

  function toggleCapability(name: string) {
    if (value.includes(name)) {
      setRecusa(null);
      onChange(value.filter((x) => x !== name));
      return;
    }
    applySelection(
      [...catalogo.map((c) => c.name), ...remotas, ...orfas].filter(
        (n) => value.includes(n) || n === name,
      ),
      `${t("You've already turned on")} ${TETO_TOOLS_POR_AGENTE} ${t("capabilities. Turn one off before turning on another.")}`,
    );
  }

  if (query.isLoading) {
    return <p className="text-sm text-muted-foreground">{t("Loading capabilities…")}</p>;
  }
  if (query.isError) {
    return (
      <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        {t("Couldn't load capabilities. Reload the page.")}
      </p>
    );
  }

  return (
    <div className="space-y-4" data-testid="tool-picker">
      {/* Limit usage — the count that prevents surprises when saving. */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 p-3">
        <p className="text-sm">
          <strong data-testid="consumo-teto">
            {value.length} {t("of")} {TETO_TOOLS_POR_AGENTE}
          </strong>{" "}
          {t("capabilities enabled")}
        </p>
        <p className="text-xs text-muted-foreground">
          {full
            ? t("Limit reached. Turn something off to turn something else on.")
            : t("Above that, the agent gets confused when choosing what to use.")}
        </p>
      </div>

      {recusa && recusa.pacote === null ? <LimitNotice texto={recusa.texto} /> : null}

      {/* Default path: packages organized by journey. */}
      <div className="grid gap-3">
        {PACOTES.map((toolBundle) => {
          const automatic = capacidadesAutomaticasDoPacote(catalogo, toolBundle.id);
          const critical = capacidadesCriticasDoPacote(catalogo, toolBundle.id);
          const status = estadoDoPacote(value, catalogo, toolBundle.id);
          const total = automatic.length + critical.length;
          const enabledItems = [...automatic, ...critical].filter((n) =>
            value.includes(n),
          ).length;
          const empty = total === 0;

          return (
            <div
              key={toolBundle.id}
              data-testid={`pacote-${toolBundle.id}`}
              data-estado={status}
              className="space-y-3 rounded-md border border-border/60 p-4"
            >
              <div className="flex items-start gap-3">
                <Switch
                  id={`pacote-${toolBundle.id}`}
                  data-testid={`switch-pacote-${toolBundle.id}`}
                  checked={status === "ligado"}
                  onCheckedChange={(v) => togglePackage(toolBundle.id, v)}
                  disabled={disabled || empty}
                  aria-label={t(toolBundle.rotulo)}
                />
                <div className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor={`pacote-${toolBundle.id}`}
                      className="cursor-pointer text-sm font-medium"
                    >
                      {t(toolBundle.rotulo)}
                    </label>
                    {status === "parcial" ? (
                      <Badge variant="outline" className="text-[11px]">
                        {t("partial")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{t(toolBundle.explicacao)}</p>
                  <p className="text-xs text-muted-foreground" data-testid={`contagem-${toolBundle.id}`}>
                    {textoDaContagem(total, enabledItems, t)}
                  </p>
                </div>
              </div>

              {recusa && recusa.pacote === toolBundle.id ? <LimitNotice texto={recusa.texto} /> : null}

              {/* Critical capabilities never come through a package: they require an explicit human selection. */}
              {critical.length > 0 ? (
                <div
                  data-testid={`criticas-${toolBundle.id}`}
                  className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-2"
                >
                  <p className="text-xs font-medium text-destructive">
                    {t("Only by turning them on one by one — the package won't turn them on for you:")}
                  </p>
                  {critical.map((name) => {
                    const capability = byName.get(name);
                    if (!capability) return null;
                    const checked = value.includes(name);
                    return (
                      <CapabilityCard
                        key={name}
                        capacidade={capability}
                        marcada={checked}
                        bloqueada={!checked && (full || !capability.marcavel)}
                        onToggle={() => toggleCapability(name)}
                        disabled={disabled}
                      />
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Advanced mode: the full list, capability by capability. */}
      <div className="space-y-2">
        <button
          type="button"
          data-testid="toggle-avancado"
          aria-expanded={advanced}
          onClick={() => setAdvanced((v) => !v)}
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {advanced ? t("Hide the full list") : t("Choose one by one (advanced mode)")}
        </button>

        {advanced ? (
          <div
            data-testid="lista-avancada"
            className="space-y-1 rounded-md border border-border/60 p-3"
          >
            <p className="pb-1 text-xs text-muted-foreground">
              {t(
                "Each row is a capability. The name in gray is how it appears to whoever integrates with the system from outside.",
              )}
            </p>
            {catalogo.map((capability) => {
              const checked = value.includes(capability.name);
              return (
                <CapabilityCard
                  key={capability.name}
                  capacidade={capability}
                  marcada={checked}
                  bloqueada={!checked && full}
                  onToggle={() => toggleCapability(capability.name)}
                  disabled={disabled}
                  mostrarNomeTecnico
                />
              );
            })}
          </div>
        ) : null}
      </div>

      {savedDisabledItems.length > 0 ? (
        <p
          data-testid="capacidades-desligadas-pela-organizacao"
          className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground"
        >
          {t(
            "Proposals is off in this organization: the automatic proposal draft stays saved and takes effect again once someone turns it on in Settings › Proposals.",
          )}
        </p>
      ) : null}

      {orfas.length > 0 ? (
        <div
          data-testid="capacidades-orfas"
          className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400"
        >
          <p>
            {orfas.length === 1
              ? t("One enabled capability no longer exists")
              : `${orfas.length} ${t("enabled capabilities no longer exist")}`}{" "}
            {t("in this version of the system (")}
            {orfas.join(", ")}
            {t("). They're still saved, but the agent can't use them.")}
          </p>
          <button
            type="button"
            data-testid="remover-orfas"
            disabled={disabled}
            onClick={() => {
              setRecusa(null);
// Remote tools (#3586) are not in the catalog and are not orphans either:
// "disable orphans" must not disable them.
              onChange(value.filter((id) => byName.has(id) || remotas.includes(id)));
            }}
            className="font-medium underline underline-offset-4 disabled:opacity-50"
          >
            {t("Turn off")} {orfas.length === 1 ? t("that capability") : t("those capabilities")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
