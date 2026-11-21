"use client";
/**
 * O painel do papel SEGURANÇA (spec 16 §3.3 e §6) — o terceiro papel, que existia
 * no motor e não existia na tela.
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

function Conferencia({
  c,
  ordem,
  estado,
  podeEditar,
  salvando,
  onToggle,
}: {
  c: ConferenciaDeSaida;
  ordem: number | null;
  estado: CamadaDeSeguranca | undefined;
  podeEditar: boolean;
  salvando: boolean;
  /** Só o valor: QUAL camada gravar é decisão de quem monta o item, não do item. */
  onToggle: (v: boolean) => void;
}) {
  const t = useT();
  // Prefixo próprio para o ITEM: os controles dentro dele têm testid começando em
  // `conferencia-`, e contar por esse prefixo misturava os dois — a contagem …
  return (
    <li data-testid={`item-conferencia-${c.nome}`} className="flex gap-3 py-3">
      <span
        aria-hidden
        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground"
      >
        {ordem ?? "•"}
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
                checked={estado?.efetivo ?? false}
                disabled={!podeEditar || salvando}
                onCheckedChange={(v) => onToggle(v)}
                aria-label={t(c.rotulo)}
              />
              <span className="text-xs text-muted-foreground">
                {estado === undefined
                  ? t("loading…")
                  : estado.escolha === null
                    ? c.escolha.consultaModelo
                      ? `${estado.efetivo ? t("On") : t("Off")} ${t("— comes from the server configuration")}`
                      : estado.efetivo
                        ? t("On")
                        : t("Off")
                    : estado.escolha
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
              // Sem modelo, sem link para Provedores: a camada não usa nenhum.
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
  const gravar = useSetGuardrailLayer();

  const porNome = new Map((camadas.data?.camadas ?? []).map((c) => [c.layer as string, c]));
  const podeEditar = camadas.data?.podeEditar ?? false;
  // `camada` — a chave de `org_guardrail_layers` — e NÃO `nome`, que é o
  // identificador de tela.
  const props = (camada: ConferenciaDeSaida["camada"]) => ({
    estado: camada === null ? undefined : porNome.get(camada),
    podeEditar,
    salvando: gravar.isPending,
    onToggle: (v: boolean) => {
      if (camada !== null) gravar.mutate({ layer: camada, enabled: v });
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
            <Conferencia key={c.nome} c={c} ordem={i + 1} {...props(c.camada)} />
          ))}
        </ul>
      </Card>

      <Card className="space-y-2 p-4">
        <h3 className="text-sm font-medium">{t("Before the assistant reads")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("This one runs on the incoming message, before the others — that's why it appears separately.")}
        </p>
        <ul className="divide-y">
          <Conferencia c={CONFERENCIA_DE_ENTRADA} ordem={null} {...props(CONFERENCIA_DE_ENTRADA.camada)} />
        </ul>
      </Card>
    </div>
  );
}
