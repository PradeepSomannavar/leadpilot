"use client";

import { Button } from "@/components/ui/button";
import { actionsThatCloseLoop, LEAD_LOOP_MESSAGE } from "@/lib/schemas/webhooks";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";
import { ACTION_LABELS, offeredAction, type ActionType } from "@/app/app/webhooks/_components/labels";
import { useEnabledModules } from "@/hooks/auth/AuthProvider";

import { PALETTE_ACTIONS, CONDITIONS_VISUAL, ACTION_VISUAL, type BoxVisual } from "./visual";

export const AUTOMATION_DND = "application/x-automacao-caixa";
export type PaletteItem = ActionType | "condicoes";

interface Props {
  evento: string;
  temCondicoes: boolean;
  onAdd: (tipo: PaletteItem) => void;
  variant?: "desktop" | "mobile";
}

/** A paleta do designer — o mesmo formato da do construtor de follow-up. */
export function AutomationPalette({ evento, temCondicoes, onAdd, variant = "desktop" }: Props) {
  const t = useT();
  const modulosLigados = useEnabledModules();
  const mobile = variant === "mobile";
  const item = (tipo: PaletteItem, visual: BoxVisual, titulo: string, travado: string | null) => {
    const Icone = visual.icon;
    return (
      <Button
        key={tipo}
        type="button"
        variant="secondary"
        size="sm"
        className="h-auto min-h-9 justify-start gap-2 py-1.5 text-left"
        draggable={!travado}
        disabled={!!travado}
        title={travado ?? titulo}
        onDragStart={(e) => {
          e.dataTransfer.setData(AUTOMATION_DND, tipo);
          e.dataTransfer.effectAllowed = "move";
        }}
        onClick={() => onAdd(tipo)}
        data-testid={`paleta-${tipo}`}
      >
        <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full", visual.chipClassName)}>
          <Icone size={14} aria-hidden />
        </span>
        <span className="whitespace-normal">{t(visual.paleta)}</span>
      </Button>
    );
  };
  return (
    <aside
      className={cn(
        "flex flex-col gap-1.5 overflow-y-auto p-3",
        mobile ? "h-full w-full" : "hidden w-56 shrink-0 border-r border-border bg-surface lg:flex",
      )}
      data-testid="paleta-da-automacao"
    >
      <h2 className="px-1 pb-1 text-xs font-medium uppercase tracking-wide text-text-muted">{t("Filter")}</h2>
      {item(
        "condicoes",
        CONDITIONS_VISUAL,
        t("Terms"),
        temCondicoes ? t("Conditions go in a single box, and it's already in the diagram.") : null,
      )}
      <h2 className="px-1 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-text-muted">{t("Actions")}</h2>
      {PALETTE_ACTIONS.filter((tipo) => offeredAction(tipo, modulosLigados)).map((tipo) =>
        item(
          tipo,
          ACTION_VISUAL[tipo],
          t(ACTION_LABELS[tipo]),
          actionsThatCloseLoop(evento, [{ type: tipo }]).length > 0 ? t(LEAD_LOOP_MESSAGE) : null,
        ),
      )}
      <p className="px-1 pt-3 text-xs text-text-muted">
        {t("Click to place it right after the selected box. Drag to drop it wherever you want and connect it by hand.")}
      </p>
    </aside>
  );
}
