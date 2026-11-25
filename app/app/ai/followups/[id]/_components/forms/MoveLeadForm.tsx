"use client";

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
import { etapasPorFunil, nomeDaEtapa } from "@/hooks/followup/useEtapasDeGatilho";
import { useT } from "@/hooks/i18n/useT";
import { moveLeadConfigSchema } from "@/lib/followup/graph-schema";
import { motivosDoFunil, opcoesDeMotivoDePerda } from "@/lib/leads/motivos-de-perda-do-funil";
import { rotuloDoMotivoDePerda } from "@/lib/schemas/leads";

import { useEtapasDoFluxo } from "../EtapasDoFluxo";
import type { ConfigOf } from "./shared";

/** The `move_lead` node (#2065) — choose the stage the card moves to. */
export function MoveLeadForm({
  config,
  onChange,
}: {
  config: ConfigOf<"move_lead">;
  onChange: (c: ConfigOf<"move_lead">) => void;
}) {
  const t = useT();
  const { etapas: stages, carregando: loading, falhou } = useEtapasDoFluxo();
  const pipelines = etapasPorFunil(stages);
  const value = config.stage_id;
  const known = pipelines.some((f) => f.etapas.some((e) => e.stageId === value));
  const selectedStage = stages.find((e) => e.stageId === value);
  const isLoss = selectedStage?.isPerda === true;
  const currentReason = (config.lost_reason ?? "").trim();
  const options = opcoesDeMotivoDePerda(motivosDoFunil(selectedStage?.settingsDoFunil ?? null));
  const reasonInList = currentReason !== "" && options.some((o) => o.valor === currentReason);

  return (
    <div className="space-y-2">
      <Label htmlFor="move-lead-etapa">{t("Destination stage")}</Label>
      <Select
        value={known ? value : ""}
        onValueChange={(stageId) => {
          const destino = stages.find((e) => e.stageId === stageId);
          const keptReason = (config.lost_reason ?? "").trim();
// Keep the reason only if it exists in the DESTINATION pipeline's options:
          const destinationOptions = opcoesDeMotivoDePerda(motivosDoFunil(destino?.settingsDoFunil ?? null));
          const parsed =
            destino?.isPerda === true && keptReason && destinationOptions.some((o) => o.valor === keptReason)
              ? moveLeadConfigSchema.safeParse({ stage_id: stageId, lost_reason: keptReason })
              : moveLeadConfigSchema.safeParse({ stage_id: stageId });
          if (parsed.success) onChange(parsed.data);
        }}
        disabled={loading || falhou}
      >
        <SelectTrigger id="move-lead-etapa" aria-label={t("Destination stage")}>
          <SelectValue placeholder={loading ? t("Loading stages…") : t("Choose the stage")} />
        </SelectTrigger>
        <SelectContent>
          {pipelines.map((pipeline) => (
            <SelectGroup key={pipeline.id}>
              <SelectLabel>{pipeline.nome}</SelectLabel>
              {pipeline.etapas.map((stage) => (
                <SelectItem key={stage.stageId} value={stage.stageId}>
                  {nomeDaEtapa(stage)}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {isLoss && (
        <div className="space-y-2">
          <Label htmlFor="move-lead-motivo">{t("Loss reason")}</Label>
          <Select
            value={reasonInList ? currentReason : ""}
            onValueChange={(motivo) => {
              const parsed = moveLeadConfigSchema.safeParse(
                motivo ? { stage_id: value, lost_reason: motivo } : { stage_id: value },
              );
              if (parsed.success) onChange(parsed.data);
            }}
            disabled={loading || falhou}
          >
            <SelectTrigger id="move-lead-motivo" aria-label={t("Loss reason")}>
              <SelectValue placeholder={t("Choose the reason")} />
            </SelectTrigger>
            <SelectContent>
              {options.map((option) => (
                <SelectItem key={option.valor} value={option.valor}>
                  {option.doFunil ? option.valor : t(rotuloDoMotivoDePerda(option.valor))}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isLoss && !reasonInList && (
            <p role="alert" className="text-xs text-destructive">
              {t("Choose the loss reason.")}
            </p>
          )}
        </div>
      )}
      {falhou && (
        <p className="text-xs text-warning-fg">
          {t(
            "I couldn't load the stages right now. What was chosen is still saved — reload the page to choose another one.",
          )}
        </p>
      )}
      <p className="text-xs text-text-muted">
        {t("The card moves to this stage of the same pipeline — switching pipelines is rejected, as on the board.")}
      </p>
    </div>
  );
}
