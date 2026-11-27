"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { useEtapasDeGatilho } from "@/hooks/followup/useEtapasDeGatilho";
import { useInstalarModelo } from "@/hooks/followup/useInstalarModelo";
import {
  MODELOS_DE_FOLLOWUP,
  horizonteDoModeloMs,
  toquesDoModelo,
  type ModeloDeFollowup,
} from "@/lib/followup/modelos";
import { Clock, PaperPlaneTilt } from "@/lib/ui/icons";

/** The TEMPLATE GALLERY — the entry point for a clinic starting from scratch. */
interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
/** Names of flows the organization already has — used to mark an installed template. */
  nomesExistentes: string[];
}

const DAY_MS = 86_400_000;

/**
 * "10 days," "2 months" — the operator-facing time horizon, not milliseconds.
 * The unit passes through t(): hardcoding it here produced "da seguimiento durante 12 dias" in Spanish.
 */
function readableHorizon(ms: number, t: (text: string) => string): string {
  const days = Math.round(ms / DAY_MS);
  if (days < 31) return days <= 1 ? `1 ${t("day")}` : `${days} ${t("days")}`;
  const months = Math.round(days / 30);
  return months <= 1 ? `1 ${t("month")}` : `${months} ${t("months")}`;
}

export function ModelosDialog({ open, onOpenChange, nomesExistentes: existingNames }: Props) {
  const t = useT();
  const router = useRouter();
  const install = useInstalarModelo();
  const [stageByTemplate, setStageByTemplate] = useState<Record<string, string>>({});
  const [error, setError] = useState<{ modelo: string; mensagem: string } | null>(null);

// Fetch stages only when the dialog opens — the catalog is viewed far more
// often than templates are installed, and two-thirds of templates need no stage.
  const { etapas: stages, carregando: loading } = useEtapasDeGatilho(open);

  const byPipeline = stages.reduce<Array<{ id: string; nome: string; etapas: typeof stages }>>(
    (groups, stage) => {
      const group = groups.find((g) => g.id === stage.pipelineId);
      if (group) group.etapas.push(stage);
      else groups.push({ id: stage.pipelineId, nome: stage.pipelineName, etapas: [stage] });
      return groups;
    },
    [],
  );

  const onInstall = (template: ModeloDeFollowup) => {
    setError(null);
    install.mutate(
      {
        model_id: template.id,
        ...(template.pedeEtapa ? { stage_id: stageByTemplate[template.id] } : {}),
      },
      {
// Go straight to the builder: installation is not the end but the beginning —
// there the user reviews the copy, adjusts the clinic's voice, and publishes.
        onSuccess: (created) => {
          onOpenChange(false);
          router.push(`/app/ai/followups/${created.id}`);
        },
        onError: (err: unknown) => {
          setError({
            modelo: template.id,
            mensagem:
              err instanceof Error && err.message
                ? t(err.message)
                : t("Couldn't install the template. Try again."),
          });
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("Ready-made templates")}</DialogTitle>
          <DialogDescription>
            {t(
              "Flows with the texts already written, for the four moments when a patient disappears midway. Installing doesn't send a message to anyone: the flow starts as a draft for you to review.",
            )}
          </DialogDescription>
        </DialogHeader>

        <ul className="flex flex-col gap-3">
          {MODELOS_DE_FOLLOWUP.map((template) => {
            const alreadyInstalled = existingNames.includes(template.nome);
            const selectedStage = stageByTemplate[template.id];
            const missingStage = template.pedeEtapa && !selectedStage;
            const installing = install.isPending && install.variables?.model_id === template.id;

            return (
              <li
                key={template.id}
                data-testid={`modelo-${template.id}`}
                className="flex flex-col gap-3 rounded-lg border border-border p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="neutral">{t(template.jornada)}</Badge>
                      <h3 className="font-medium">{template.nome}</h3>
                    </div>
                    <p className="mt-1 text-sm text-text-muted">{t(template.resumo)}</p>
                  </div>
                  {alreadyInstalled && <Badge variant="success">{t("Already installed")}</Badge>}
                </div>

                <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-text-muted">
                  <div className="flex items-center gap-1.5">
                    <PaperPlaneTilt size={13} aria-hidden />
                    <dt className="sr-only">{t("Messages")}</dt>
                    <dd>
                      {toquesDoModelo(template.grafo)} {t("messages, if no one replies")}
                    </dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Clock size={13} aria-hidden />
                    <dt className="sr-only">{t("Duration")}</dt>
                    <dd>
                      {t("follows up for")} {readableHorizon(horizonteDoModeloMs(template.grafo), t)}
                    </dd>
                  </div>
                </dl>

                <p className="text-xs text-text-muted">
                  <span className="font-medium text-text">{t("Triggers when")}:</span>{" "}
                  {t(template.oQueDispara)}
                </p>

                {template.pedeEtapa && (
                  <div className="space-y-1.5">
                    <Label htmlFor={`etapa-${template.id}`} className="text-xs">
                      {t("Pipeline stage that triggers")}
                    </Label>
                    <Select
                      value={selectedStage ?? ""}
                      onValueChange={(v) =>
                        setStageByTemplate((before) => ({ ...before, [template.id]: v }))
                      }
                    >
                      <SelectTrigger id={`etapa-${template.id}`}>
                        <SelectValue
                          placeholder={
                            loading ? t("Loading stages…") : t("Choose the stage")
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {byPipeline.map((pipeline) => (
                          <SelectGroup key={pipeline.id}>
                            <SelectLabel>{pipeline.nome}</SelectLabel>
                            {pipeline.etapas.map((stage) => (
// A stage name alone does not identify a stage:
// two pipelines are enough to create duplicate names.
                              <SelectItem key={stage.stageId} value={stage.stageId}>
                                {stage.stageName} · {stage.pipelineName}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {error?.modelo === template.id && (
                  <p role="alert" data-testid="erro-do-modelo" className="text-sm text-error-fg">
                    {error.mensagem}
                  </p>
                )}

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => onInstall(template)}
                    disabled={installing || missingStage}
                  >
                    {installing ? t("Installing…") : t("Install")}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>

        <p className="rounded-md bg-surface-elevated p-3 text-xs text-text-muted">
          {t(
            "After installing: review the texts in the builder, click Publish, and turn on the flow in your agent (Agents › Follow-up). Without a published agent arming the flow, the automatic trigger won't fire.",
          )}
        </p>
      </DialogContent>
    </Dialog>
  );
}
