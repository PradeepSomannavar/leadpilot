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

/** O que a rota `/api/v1/mcp/tools` serve (snake_case no wire). */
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

const TODOS_OS_PACOTES: ReadonlyArray<ToolBundle> = PACOTES.map((p) => p.id);

const CLASSE_RISCO: Record<ToolRisk, string> = {
  seguro: "border-border/60 text-muted-foreground",
  atencao: "border-amber-500/40 text-amber-700 dark:text-amber-400",
  critico: "border-destructive/40 text-destructive",
};

function BadgeRisco({ risco }: { risco: ToolRisk }) {
  const t = useT();
  const meta = riscoMeta(risco);
  return (
    <Badge variant="outline" className={`text-[11px] ${CLASSE_RISCO[risco]}`} title={t(meta.explicacao)}>
      {t(meta.rotulo)}
    </Badge>
  );
}

/** Ficha de uma capacidade — o que ela faz, o que toca, quanto pode doer. */
function FichaCapacidade({
  capacidade,
  marcada,
  bloqueada,
  onToggle,
  disabled,
  mostrarNomeTecnico,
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
      data-testid={`capacidade-${capacidade.name}`}
      data-marcada={marcada ? "sim" : "nao"}
      data-risco={capacidade.risco}
      className={`flex cursor-pointer items-start gap-3 rounded-md p-2 hover:bg-muted/40 ${
        bloqueada ? "opacity-60" : ""
      }`}
    >
      <input
        type="checkbox"
        className="mt-1 h-4 w-4 shrink-0 rounded-md border-border accent-primary"
        checked={marcada}
        onChange={onToggle}
        disabled={disabled || (bloqueada && !marcada)}
        aria-label={t(capacidade.rotulo)}
      />
      <span className="flex-1 space-y-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{t(capacidade.rotulo)}</span>
          <BadgeRisco risco={capacidade.risco} />
          <span className="text-xs text-muted-foreground">· {t(capacidade.o_que_toca)}</span>
        </span>
        <span className="block text-xs text-muted-foreground">{t(capacidade.explicacao)}</span>
        {capacidade.motivo_nao_marcavel ? (
          // O motivo do descarte, NA TELA. Antes disto o dono marcava e o engine
// discarded them; the notice existed only in the worker log, which no one reads.
          <span
            data-testid={`motivo-nao-marcavel-${capacidade.name}`}
            className="block text-xs text-sky-700 dark:text-sky-400"
          >
            {t(capacidade.motivo_nao_marcavel)}
          </span>
        ) : null}
        {mostrarNomeTecnico ? (
          <code className="block font-mono text-[11px] text-muted-foreground">
            {capacidade.name}
          </code>
        ) : null}
      </span>
    </label>
  );
}

/** A recusa por teto. `role="alert"` faz leitor de tela anunciar na hora; */
function AvisoTeto({ texto }: { texto: string }) {
  const ref = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [texto]);
  return (
    <p
      ref={ref}
      role="alert"
      data-testid="aviso-teto"
      className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
    >
      {texto}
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

export function ToolPicker({ value: valorSalvo, onChange, disabled, ocultar }: Props) {
  const t = useT();
  const value = React.useMemo(
    () => (ocultar === undefined ? valorSalvo : valorSalvo.filter((id) => !ocultar.includes(id))),
    [valorSalvo, ocultar],
  );
  const [avancado, setAvancado] = React.useState(false);
// `pacote` says WHERE the rejection occurred. The notice used to appear only at the top of the selector,
// so someone clicking a package farther down (after scrolling) saw the switch …
  const [recusa, setRecusa] = React.useState<{ texto: string; pacote: ToolBundle | null } | null>(
    null,
  );

  const query = useCatalogoDeFerramentas();

  const catalogo = React.useMemo<McpToolMeta[]>(
    () => (query.data?.tools ?? []).filter((c) => !(ocultar ?? []).includes(c.name)),
    [query.data, ocultar],
  );
  const desligadasPelaOrg = React.useMemo(
    () => new Set(query.data?.desligadas ?? []),
    [query.data],
  );
  const porNome = React.useMemo(
    () => new Map(catalogo.map((c) => [c.name, c])),
    [catalogo],
  );

  const vagas = vagasRestantes(value);
  const cheio = vagas <= 0;

/** Saved IDs no longer offered by the server — hiding them would be misleading. */
  const orfas = value.filter(
    (id) => !ehToolIdRemoto(id) && !porNome.has(id) && !desligadasPelaOrg.has(id),
  );
  /** Escolhas de ferramenta do SERVIDOR MCP EXTERNO (`mcp_externo:*`, #3586). */
  const remotas = value.filter((id) => ehToolIdRemoto(id));
/** Saved IDs for capabilities disabled by the organization — they take effect again when enabled. */
  const desligadasSalvas = value.filter((id) => desligadasPelaOrg.has(id));

/** `vagasExigidas` is what DECIDES; by default it is the result size. */
  function aplicar(
    proximo: string[],
    motivoSeRecusar: string,
    vagasExigidas = proximo.length,
    pacote: ToolBundle | null = null,
  ) {
    if (vagasExigidas > TETO_TOOLS_POR_AGENTE) {
      setRecusa({ texto: motivoSeRecusar, pacote });
      return;
    }
    setRecusa(null);
    onChange(proximo);
  }

  function alternarPacote(pacote: ToolBundle, ligar: boolean) {
    if (ligar) {
      const proximo = ligarPacote(value, catalogo, pacote);
// The excess also counts the package's CRITICAL capabilities (issue #162):
      const exigidas = vagasExigidasPeloPacote(value, catalogo, pacote);
      const excedente = exigidas - TETO_TOOLS_POR_AGENTE;
      aplicar(
        proximo,
        `${t("Turning on this package would go over")} ${TETO_TOOLS_POR_AGENTE} ${t("capabilities (missing")} ${excedente} ${
          excedente === 1 ? t("slot") : t("slots")
        }${t("). Turn off a package you use less first.")}`,
        exigidas,
        pacote,
      );
    } else {
      setRecusa(null);
      onChange(desligarPacote(value, catalogo, pacote, TODOS_OS_PACOTES));
    }
  }

  function alternarCapacidade(name: string) {
    if (value.includes(name)) {
      setRecusa(null);
      onChange(value.filter((x) => x !== name));
      return;
    }
    aplicar(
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
      {/* Consumo do teto — o número que impede a surpresa no salvar. */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-muted/30 p-3">
        <p className="text-sm">
          <strong data-testid="consumo-teto">
            {value.length} {t("of")} {TETO_TOOLS_POR_AGENTE}
          </strong>{" "}
          {t("capabilities enabled")}
        </p>
        <p className="text-xs text-muted-foreground">
          {cheio
            ? t("Limit reached. Turn something off to turn something else on.")
            : t("Above that, the agent gets confused when choosing what to use.")}
        </p>
      </div>

      {recusa && recusa.pacote === null ? <AvisoTeto texto={recusa.texto} /> : null}

      {/* Caminho padrão: pacotes por jornada. */}
      <div className="grid gap-3">
        {PACOTES.map((pacote) => {
          const automaticas = capacidadesAutomaticasDoPacote(catalogo, pacote.id);
          const criticas = capacidadesCriticasDoPacote(catalogo, pacote.id);
          const estado = estadoDoPacote(value, catalogo, pacote.id);
          const total = automaticas.length + criticas.length;
          const ligadas = [...automaticas, ...criticas].filter((n) =>
            value.includes(n),
          ).length;
          const vazio = total === 0;

          return (
            <div
              key={pacote.id}
              data-testid={`pacote-${pacote.id}`}
              data-estado={estado}
              className="space-y-3 rounded-md border border-border/60 p-4"
            >
              <div className="flex items-start gap-3">
                <Switch
                  id={`pacote-${pacote.id}`}
                  data-testid={`switch-pacote-${pacote.id}`}
                  checked={estado === "ligado"}
                  onCheckedChange={(v) => alternarPacote(pacote.id, v)}
                  disabled={disabled || vazio}
                  aria-label={t(pacote.rotulo)}
                />
                <div className="flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor={`pacote-${pacote.id}`}
                      className="cursor-pointer text-sm font-medium"
                    >
                      {t(pacote.rotulo)}
                    </label>
                    {estado === "parcial" ? (
                      <Badge variant="outline" className="text-[11px]">
                        {t("partial")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">{t(pacote.explicacao)}</p>
                  <p className="text-xs text-muted-foreground" data-testid={`contagem-${pacote.id}`}>
                    {textoDaContagem(total, ligadas, t)}
                  </p>
                </div>
              </div>

              {recusa && recusa.pacote === pacote.id ? <AvisoTeto texto={recusa.texto} /> : null}

              {/* Crítico nunca entra por pacote: exige o dedo do humano. */}
              {criticas.length > 0 ? (
                <div
                  data-testid={`criticas-${pacote.id}`}
                  className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-2"
                >
                  <p className="text-xs font-medium text-destructive">
                    {t("Only by turning them on one by one — the package won't turn them on for you:")}
                  </p>
                  {criticas.map((name) => {
                    const capacidade = porNome.get(name);
                    if (!capacidade) return null;
                    const marcada = value.includes(name);
                    return (
                      <FichaCapacidade
                        key={name}
                        capacidade={capacidade}
                        marcada={marcada}
                        bloqueada={!marcada && (cheio || !capacidade.marcavel)}
                        onToggle={() => alternarCapacidade(name)}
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

      {/* Modo avançado: a lista inteira, capacidade por capacidade. */}
      <div className="space-y-2">
        <button
          type="button"
          data-testid="toggle-avancado"
          aria-expanded={avancado}
          onClick={() => setAvancado((v) => !v)}
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {avancado ? t("Hide the full list") : t("Choose one by one (advanced mode)")}
        </button>

        {avancado ? (
          <div
            data-testid="lista-avancada"
            className="space-y-1 rounded-md border border-border/60 p-3"
          >
            <p className="pb-1 text-xs text-muted-foreground">
              {t(
                "Each row is a capability. The name in gray is how it appears to whoever integrates with the system from outside.",
              )}
            </p>
            {catalogo.map((capacidade) => {
              const marcada = value.includes(capacidade.name);
              return (
                <FichaCapacidade
                  key={capacidade.name}
                  capacidade={capacidade}
                  marcada={marcada}
                  bloqueada={!marcada && cheio}
                  onToggle={() => alternarCapacidade(capacidade.name)}
                  disabled={disabled}
                  mostrarNomeTecnico
                />
              );
            })}
          </div>
        ) : null}
      </div>

      {desligadasSalvas.length > 0 ? (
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
              onChange(value.filter((id) => porNome.has(id) || remotas.includes(id)));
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
