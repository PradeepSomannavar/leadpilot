"use client";
/**
 * The SECURITY role panel (spec 16 §3.3 and §6) — the third role, which existed
 * in the engine but not on screen.
 */
import * as React from "react";

import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

import {
  useGuardrailLayers,
  useSetGuardrailLayer,
  type CamadaDeSeguranca,
} from "@/hooks/ai/useGuardrailLayers";

import {
  CONFERENCIAS_DE_SAIDA,
  CONFERENCIA_DE_ENTRADA,
  type ConferenciaDeSaida,
} from "@/lib/ai/guardrails/lista-de-conferencia";
import { AjustesDeEstilo } from "./AjustesDeEstilo";

function CheckItem({
  c,
  ordem: order,
  estado: status,
  podeEditar: canEdit,
  salvando: saving,
  onToggle,
}: {
  c: ConferenciaDeSaida;
  ordem: number | null;
  estado: CamadaDeSeguranca | undefined;
  podeEditar: boolean;
  salvando: boolean;
/** Value only: WHICH layer to write is decided by the caller, not the item. */
  onToggle: (v: boolean) => void;
}) {
  const t = useT();
// A prefix unique to the ITEM: its controls have test IDs starting with
// `conferencia-`, and counting with that prefix mixed the two — the count …
  return (
    <li data-testid={`item-conferencia-${c.nome}`} className="flex gap-3 py-3">
      <span
        aria-hidden
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground"
      >
        {order ?? "•"}
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium">{t(c.rotulo)}</p>
        <p className="text-xs text-muted-foreground">{t(c.oQueProtege)}</p>
        {c.escolha === null ? (
          <p data-testid={`conferencia-${c.nome}-fixa`} className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {t(c.escolhaEmOutraTela ?? "This can't be turned off.")}
            </span>{" "}
            {t(c.porQueNaoSeDesliga)}
          </p>
        ) : (
          <div data-testid={`conferencia-${c.nome}-escolha`} className="space-y-1">
            <div className="flex items-center gap-2">
              <Switch
                data-testid={`conferencia-${c.nome}-liga`}
                checked={status?.efetivo ?? false}
                disabled={!canEdit || saving}
                onCheckedChange={(v) => onToggle(v)}
                aria-label={t(c.rotulo)}
              />
              <span className="text-xs text-muted-foreground">
                {status === undefined
                  ? t("loading…")
                  : status.escolha === null
                    ? c.escolha.consultaModelo
                      ? `${status.efetivo ? t("On") : t("Off")} ${t("— comes from the server configuration")}`
                      : status.efetivo
                        ? t("On")
                        : t("Off")
                    : status.escolha
                      ? t("Turned on by you")
                      : t("Turned off by you")}
              </span>
            </div>
            {c.escolha.consultaModelo ? (
              <p className="text-xs text-muted-foreground">
                {t("Costs")} {t(c.escolha.custo)}
                {t(". The model used is chosen in")}{" "}
                <a className="underline underline-offset-2" href="/app/ai/providers">
                  {t("AI providers")}
                </a>
                .
              </p>
            ) : (
// No model, no link to Providers: this layer uses none.
              <p className="text-xs text-muted-foreground">{t(c.escolha.custo)}</p>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

export function PainelDeSeguranca() {
  const t = useT();
  const camadas = useGuardrailLayers();
  const save = useSetGuardrailLayer();

  const byName = new Map((camadas.data?.camadas ?? []).map((c) => [c.layer as string, c]));
  const canEdit = camadas.data?.podeEditar ?? false;
// `camada` — the key in `org_guardrail_layers` — NOT `nome`, which is the
  // identificador de tela.
  const props = (layer: ConferenciaDeSaida["camada"]) => ({
    estado: layer === null ? undefined : byName.get(layer),
    podeEditar: canEdit,
    salvando: save.isPending,
    onToggle: (v: boolean) => {
      if (layer !== null) save.mutate({ layer: layer, enabled: v });
    },
  });

  return (
    <div className="space-y-4" data-testid="painel-de-seguranca">
      {/* A normalização acontece antes da cadeia abaixo; a ordem visual espelha o runtime. */}
      <AjustesDeEstilo />

      <Card className="space-y-2 p-4">
        <h3 className="text-sm font-medium">{t("Before each message goes out")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("The assistant writes, and the system checks. There are")} {CONFERENCIAS_DE_SAIDA.length}{" "}
          {t(
            "checks, in this order — the first one that blocks stops the rest, and the assistant gets the reason back to rewrite it.",
          )}
        </p>
        <ul className="divide-y">
          {CONFERENCIAS_DE_SAIDA.map((c, i) => (
            <CheckItem key={c.nome} c={c} ordem={i + 1} {...props(c.camada)} />
          ))}
        </ul>
      </Card>

      <Card className="space-y-2 p-4">
        <h3 className="text-sm font-medium">{t("Before the assistant reads")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("This one runs on the incoming message, before the others — that's why it appears separately.")}
        </p>
        <ul className="divide-y">
          <CheckItem c={CONFERENCIA_DE_ENTRADA} ordem={null} {...props(CONFERENCIA_DE_ENTRADA.camada)} />
        </ul>
      </Card>
    </div>
  );
}
