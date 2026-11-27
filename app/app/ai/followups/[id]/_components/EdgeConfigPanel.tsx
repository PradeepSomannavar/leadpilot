"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ArrowRight, Trash } from "@/lib/ui/icons";
import { conditionKey } from "@/lib/followup/edge-condition-options";
import { branchIdForCondition, nodeBranches } from "@/lib/followup/graph-schema";
import type { FlowEdge, FlowNode } from "@/lib/followup/graph-schema";
import { rotuloDoRamo } from "@/lib/followup/rotulo-do-ramo";
import { useT } from "@/hooks/i18n/useT";
import { useEtapasDoFluxo } from "./EtapasDoFluxo";

interface Props {
  sourceNode: FlowNode | undefined;
  targetNode: FlowNode | undefined;
  condition: FlowEdge["condition"];
  onChange: (condition: FlowEdge["condition"]) => void;
  onDelete: () => void;
}

/**
 * Selected edge panel. Options are the OUTPUTS OF THE SOURCE NODE, the same
 * ones drawn by the canvas with the same text — consistency by construction …
 */
export function EdgeConfigPanel({ sourceNode, targetNode, condition, onChange, onDelete }: Props) {
  const t = useT();
  const { nomes: names } = useEtapasDoFluxo();
  const options = nodeBranches(
    sourceNode ?? { type: "trigger", config: {} },
  ).map((branch) => ({
    key: conditionKey(branch.condition),
    label: t(rotuloDoRamo(branch, names)),
    condition: branch.condition,
  }));
  // The edge points to a branch that no longer exists (the rule was deleted):
  const currentBranch = branchIdForCondition(sourceNode, condition);
  const currentKey = currentBranch === null ? "" : conditionKey(condition);

  return (
    <div className="flex h-full flex-col gap-5 overflow-y-auto" data-testid="edge-config-panel">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-text">{t("Edge condition")}</h2>
        <p className="flex items-center gap-1.5 text-sm text-text-muted">
          <span className="truncate">{sourceNode?.label ?? "?"}</span>
          <ArrowRight size={12} aria-hidden className="shrink-0" />
          <span className="truncate">{targetNode?.label ?? "?"}</span>
        </p>
      </div>

      <div className="space-y-2 border-t border-border pt-4">
        <Label htmlFor="edge-condition">{t("When to follow this edge")}</Label>
        <Select
          value={currentKey}
          onValueChange={(v) => {
            const option = options.find((o) => o.key === v);
            if (option) onChange(option.condition);
          }}
        >
          <SelectTrigger id="edge-condition">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.key} value={o.key}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {sourceNode && nodeBranches(sourceNode).length > 1 && (
          <p className="text-xs text-text-muted">
            {t("These are the node's outputs")} &quot;{sourceNode.label}&quot; — {t("the same ones that appear on the card.")}
          </p>
        )}
      </div>

      <div className="mt-auto border-t border-border pt-4">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full text-destructive"
          data-testid="delete-edge"
          onClick={onDelete}
        >
          <Trash size={14} aria-hidden className="mr-1" />
          {t("Delete edge")}
        </Button>
      </div>
    </div>
  );
}
