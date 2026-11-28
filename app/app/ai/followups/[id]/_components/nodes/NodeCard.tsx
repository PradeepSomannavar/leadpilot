"use client";

import { Handle, Position } from "@xyflow/react";

import type { FlowBranch } from "@/lib/followup/graph-schema";
import { rotuloDoRamo } from "@/lib/followup/rotulo-do-ramo";
import type { NomesDeValor } from "@/lib/followup/vocabulario";
import { Warning } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";
import { useEtapasDoFluxo } from "../EtapasDoFluxo";
import type { NodeVisual } from "./nodeVisuals";

/**
 * A stage rule that does not point to any active stage: a name typed manually
 * before the selector ("PAID"), or a deleted/archived stage.
 */
function ruleWithoutStage(branch: FlowBranch, names: NomesDeValor): boolean {
  const check = branch.check;
  if (check === null || check.field !== "lead_stage") return false;
  const value = String(check.value).trim();
  return value !== "" && names.etapa?.(value) === null;
}

interface Props {
  id: string;
  visual: NodeVisual;
  label: string;
  subtitle: string;
  selected?: boolean;
  errors?: string[];
  showTarget?: boolean;
  showSource?: boolean;
  /**
   * The node's outputs when it has more than one. Each branch becomes ONE row
   * with a readable label and its own handle — this was the missing piece:
   */
  branches?: FlowBranch[];
}

/** Shared card shell for every node type — a card, not a bare React Flow box: */
export function NodeCard({
  id,
  visual,
  label,
  subtitle,
  selected,
  errors,
  showTarget = true,
  showSource = true,
  branches,
}: Props) {
  const t = useT();
  const { nomes: names } = useEtapasDoFluxo();
  const Icon = visual.icon;
  const hasError = (errors?.length ?? 0) > 0;
// A single output remains the familiar handle at the bottom: there is nothing
// to label, and changing it would break dragging for every unbranched node.
  const branchRows = branches !== undefined && branches.length > 1 ? branches : null;

  return (
    <div
      className={cn(
        "w-56 rounded-md border border-l-4 border-border bg-surface shadow-sm transition-shadow",
        visual.borderClassName,
        selected && "ring-2 ring-accent-500 ring-offset-1 ring-offset-bg",
        hasError && "border-error ring-2 ring-error ring-offset-1 ring-offset-bg",
      )}
      data-testid={`node-card-${id}`}
      title={hasError ? errors!.join("; ") : undefined}
    >
      {showTarget && <Handle type="target" position={Position.Top} />}
      <div className="flex items-center gap-2 px-3 py-2">
        <span
          className={cn(
            "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
            visual.chipClassName,
          )}
        >
          <Icon size={14} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-text" title={label}>
            {label}
          </p>
          <p className="line-clamp-2 break-words text-xs text-text-muted" title={subtitle}>
            {subtitle}
          </p>
        </div>
      </div>
      {hasError && (
        <p
          className="border-t border-error/30 px-3 py-1.5 text-xs leading-snug text-error-fg"
          data-testid={`node-error-${id}`}
        >
          {errors![0]}
        </p>
      )}
      {branchRows !== null && (
        <ul className="border-t border-border" data-testid={`node-branches-${id}`}>
          {branchRows.map((branch) => {
            const label = t(rotuloDoRamo(branch, names));
            const noStage = ruleWithoutStage(branch, names);
            return (
              <li
                key={branch.id}
                className={cn(
                  "relative flex items-center gap-1.5 border-t border-border/60 px-3 py-1 first:border-t-0",
// The fallback output is the only one not created by a user rule:
// it is italicized and muted to read as "everything else goes here."
                  branch.kind === "fallback" && "italic text-text-muted",
                  noStage && "text-warning-fg",
                )}
                data-testid={`node-branch-${id}-${branch.id}`}
                data-regra-sem-etapa={noStage || undefined}
                title={
                  noStage
                    ? `${label} — ${t("This rule doesn't point to an active pipeline stage. Open the node and choose the stage from the list.")}`
                    : label
                }
              >
                {noStage ? (
                  <Warning size={12} aria-hidden className="shrink-0" />
                ) : (
                  <span
                    aria-hidden
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      branch.kind === "fallback" ? "bg-text-muted/50" : "bg-accent-500",
                    )}
                  />
                )}
                {/* Three lines, not two: the rule sentence interpolates user
                    data («Etapa · Funil»), and the clipped part was precisely the
                    ending — the pipeline name needed for disambiguation. */}
                <span className="line-clamp-3 break-words text-xs leading-tight">{label}</span>
                <Handle
                  type="source"
                  id={branch.id}
                  position={Position.Right}
// One handle per ROW: each output sits beside its own label,
// making it clear which edge comes from which rule.
                  style={{ top: "50%" }}
                />
              </li>
            );
          })}
        </ul>
      )}
      {showSource && branchRows === null && <Handle type="source" position={Position.Bottom} />}
    </div>
  );
}
