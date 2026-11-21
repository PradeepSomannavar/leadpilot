"use client";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { etapasPorFunil, nomeDaEtapa, useEtapasDeGatilho } from "@/hooks/followup/useEtapasDeGatilho";
import { useT } from "@/hooks/i18n/useT";

/**
 * O valor da condição "Etapa de destino" com as etapas de TODOS os funis,
 * agrupadas por funil.
 */
export function EtapaDeQualquerFunil({
  value,
  onChange,
}: {
  value: string;
  onChange: (stageId: string) => void;
}) {
  const t = useT();
  const { etapas, carregando, falhou } = useEtapasDeGatilho();
  const funis = etapasPorFunil(etapas);
  const conhecida = etapas.some((e) => e.stageId === value);

  return (
    <div className="flex-1 basis-40 space-y-1">
      <Select value={conhecida ? value : ""} onValueChange={onChange} disabled={carregando || falhou}>
        <SelectTrigger aria-label={t("Stage")}>
          <SelectValue placeholder={carregando ? t("Loading stages…") : t("Stage")} />
        </SelectTrigger>
        <SelectContent>
          {funis.map((funil) => (
            <SelectGroup key={funil.id}>
              <SelectLabel>{funil.nome}</SelectLabel>
              {funil.etapas.map((etapa) => (
                <SelectItem key={etapa.stageId} value={etapa.stageId}>
                  {nomeDaEtapa(etapa)}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {falhou && (
        <p className="text-xs text-warning-fg">
          {t(
            "I couldn't load the stages right now. What was chosen is still saved — reload the page to choose another one.",
          )}
        </p>
      )}
    </div>
  );
}
