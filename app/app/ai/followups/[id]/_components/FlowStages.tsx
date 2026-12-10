"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";

import { stageName, useTriggerStages, type TriggerStage } from "@/hooks/followup/useEtapasDeGatilho";
import type { ValueNames } from "@/lib/followup/vocabulario";

/**
 * The pipeline stages visible to the entire builder — ONE read for the rule
 * selector, card, edge label, and edge panel.
 */
export interface FlowStages {
  /** ACTIVE stages in the organization, in pipeline order. */
  etapas: TriggerStage[];
  carregando: boolean;
  /** The read failed: the list is empty because it could not be determined, not because there are no stages. */
  falhou: boolean;
  nomes: ValueNames;
}

const NO_STAGES: FlowStages = { etapas: [], carregando: false, falhou: false, nomes: {} };

const Context = createContext<FlowStages>(NO_STAGES);

export function FlowStagesProvider({ children }: { children: ReactNode }) {
  const { etapas: stages, carregando: loading, falhou } = useTriggerStages();

  // The provider sits ABOVE the canvas: dragging a node re-renders the canvas,
  // not this component — the value changes only when stage queries change.
  const value = useMemo<FlowStages>(() => {
    const byId = new Map(stages.map((stage) => [stage.stageId, stage]));
    return {
      etapas: stages,
      carregando: loading,
      falhou,
      nomes: {
        // `null` means "does not exist" and becomes an accusation in the UI.
        // Until the list arrives — or if the read FAILED — the honest answer is "not …
        etapa: (id) => {
          const stage = byId.get(id);
          if (stage) return stageName(stage);
          return loading || falhou ? "…" : null;
        },
      },
    };
  }, [stages, loading, falhou]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useFlowStages(): FlowStages {
  return useContext(Context);
}
