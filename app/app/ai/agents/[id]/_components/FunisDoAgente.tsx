"use client";
/** WHICH PIPELINES THIS ASSISTANT CAN CHANGE (spec 17 step 3). */
import Link from "next/link";
import * as React from "react";

import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import type { PipelineResponseItem } from "@/hooks/pipelines/usePipelines";

/** How much of each pipeline the assistant can navigate (spec 17 step 4). */
export interface CoverageByPipeline {
  [pipelineId: string]: { traduzidos: number; total: number; mudo: boolean };
}

interface Props {
  funis: PipelineResponseItem[];
  /**
   * Optional: when absent, the screen says nothing about translation. Better
   * to stay quiet than show "0 of 5" for every pipeline just because the data has not arrived.
   */
  cobertura?: CoverageByPipeline;
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}

export function AgentPipelines({ funis: pipelines, value, onChange, cobertura: coverage, disabled = false }: Props) {
  const t = useT();
  const checkedItems = new Set(value);

  function toggle(id: string, marcado: boolean): void {
    const nextItems = new Set(checkedItems);
    if (marcado) nextItems.add(id);
    else nextItems.delete(id);
    onChange([...nextItems]);
  }

  const intakePipeline = pipelines.find((f) => f.is_default);
// The most important and least obvious notice on this screen: the intake pipeline is
// where the system creates a card for every new conversation (spec 17 step 1).
  const entradaDeFora = Boolean(intakePipeline && !checkedItems.has(intakePipeline.id) && value.length > 0);

// Pipelines assigned to the assistant that it cannot navigate: an unkept promise.
// The owner checked them expecting it to organize them, but it cannot.
  const checkedDisabled = pipelines
    .filter((f) => checkedItems.has(f.id) && coverage?.[f.id]?.mudo)
    .map((f) => f.name);

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="text-sm font-medium">{t("Which deals it can touch")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Check the deal boards this assistant manages. It can talk to any customer, but only move, edit, or close deals on the boards you select.",
          )}
        </p>
      </div>

      {pipelines.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("You don't have any deal boards yet. Create one in Deal boards to enable the assistant.")}
        </p>
      ) : (
        <div className="space-y-2" data-testid="agente-funis">
          {pipelines.map((f) => (
            <div key={f.id} className="flex items-center gap-2">
              {/* Native `input`, like ToolPicker alongside it: the repository has no
                  checkbox component, and adding one just for this screen
                  would give the same control two appearances on the SAME page. */}
              <input
                id={`funil-${f.id}`}
                data-testid={`funil-${f.id}`}
                type="checkbox"
                className="h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                checked={checkedItems.has(f.id)}
                onChange={(e) => toggle(f.id, e.target.checked)}
                disabled={disabled}
                aria-label={f.name}
              />
              <Label htmlFor={`funil-${f.id}`} className="text-sm font-normal">
                {f.name}
                {f.is_default ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    {t("(this is where new conversations go)")}
                  </span>
                ) : null}
                {/* Translation gaps appear only for a SELECTED pipeline: outside
                    its scope they have no cost, and showing them there would demand
                    configuration nobody promised. */}
                {checkedItems.has(f.id) && coverage?.[f.id]?.mudo ? (
                  <span
                    data-testid={`funil-mudo-${f.id}`}
                    className="ml-2 text-xs text-warning-fg"
                  >
                    {t("— it doesn't know how to organize this pipeline yet")}
                  </span>
                ) : null}
              </Label>
            </div>
          ))}
        </div>
      )}

      {value.length === 0 ? (
        <p data-testid="agente-sem-funil" className="text-xs text-muted-foreground">
          {t(
            "With no pipeline checked, it talks with clients normally, but doesn't touch any deals at all — it doesn't move, close, or tag them.",
          )}
        </p>
      ) : null}

      {checkedDisabled.length > 0 ? (
        <p data-testid="agente-funis-mudos" className="text-xs text-warning-fg">
          {checkedDisabled.length === 1
            ? `${t("You checked")} ${checkedDisabled[0]}${t(", but nobody told the assistant what each stage of that pipeline means — it will respond and leave deals stuck where they are.")}`
            : `${t("You checked")} ${checkedDisabled.length} ${t("pipelines where nobody told the assistant what each stage means — it will respond and leave deals stuck where they are.")}`}{" "}
          {/* Follow the menu path (`lib/navigation/catalogo.ts`): stages have lived
              under CRM since the navigation reorganization, while the old text
              ("Configurações › Funis") sent users to a nonexistent location. */}
          {t("This is configured in")}{" "}
          <Link
            href="/app/settings/tenant/pipelines"
            className="underline underline-offset-2"
            data-testid="agente-funis-mudos-caminho"
          >
            {`CRM › ${t("See all in CRM")} › ${t("Pipeline stages")}`}
          </Link>
          .
        </p>
      ) : null}

      {entradaDeFora ? (
        <p data-testid="agente-entrada-de-fora" className="text-xs text-warning-fg">
          {t("New conversations become deals in")} <strong>{intakePipeline?.name}</strong>
          {t(", which isn't checked. The assistant will respond and deals will pile up there without it being able to organize them.")}
        </p>
      ) : null}
    </Card>
  );
}
