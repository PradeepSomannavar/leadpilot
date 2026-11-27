"use client";

import { useState } from "react";

import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ApiError } from "@/lib/api/types";
import type { FlowGraph } from "@/lib/followup/graph-schema";
import type { PublishValidationError } from "@/lib/followup/validate-publish";
import { useT } from "@/hooks/i18n/useT";
import {
  useDisableFollowupFlow,
  usePublishFollowupFlow,
  useRollbackFollowupFlow,
  useSaveFollowupFlowDraft,
  useUpdateHandoffPolicy,
  useUpdateSendWhenAssigned,
  type FollowupFlowDetailRow,
} from "@/hooks/followup/useFollowupFlow";
import { Trash, TreeStructure } from "@/lib/ui/icons";
import { FlowStatusBadge } from "../../_components/FlowStatusBadge";
import { DeleteFollowupFlowButton } from "../../_components/DeleteFollowupFlowButton";
import { RenameFollowupFlowButton } from "../../_components/RenameFollowupFlowButton";
import { TriggerConfigControl } from "./TriggerConfigControl";

interface Props {
  flowId: string;
  flow: FollowupFlowDetailRow;
  graph: FlowGraph;
  dirty: boolean;
  selection: "node" | "edge" | null;
  onDeleteSelection: () => void;
  onSaved: (graph: FlowGraph) => void;
  onPublishErrors: (errorsByNode: Record<string, string[]>) => void;
  onPublishSuccess: () => void;
  onAutoFit?: () => void;
  canAutoFit?: boolean;
}

const HANDOFF_LABEL: Record<FollowupFlowDetailRow["handoff_policy"], string> = {
  pause: "Pause during handoff",
  cancel: "Cancel during handoff",
  allow: "Allow during handoff",
};

export function PublishBar({
  flowId,
  flow,
  graph,
  dirty,
  selection,
  onDeleteSelection,
  onSaved,
  onPublishErrors,
  onPublishSuccess,
  onAutoFit,
  canAutoFit = false,
}: Props) {
  const t = useT();
  const [openDeleteSelection, setOpenDeleteSelection] = useState(false);
  const save = useSaveFollowupFlowDraft(flowId);
  const publish = usePublishFollowupFlow(flowId);
  const disable = useDisableFollowupFlow(flowId);
  const rollback = useRollbackFollowupFlow(flowId);
  const handoffPolicy = useUpdateHandoffPolicy(flowId);
  const sendWhenAssigned = useUpdateSendWhenAssigned(flowId);
  const fromServiceFlow = flow.surface === "atendimento";

  const onSave = () => {
    save.mutate(graph, { onSuccess: () => onSaved(graph) });
  };

  const onPublish = async () => {
    try {
      await save.mutateAsync(graph);
      onSaved(graph);
    } catch {
      return; // save's own onError already toasted — don't attempt publish on a failed save
    }

    publish.mutate(undefined, {
      onSuccess: () => onPublishSuccess(),
      onError: (err) => {
        if (err instanceof ApiError && err.code === "validation_failed") {
          const errors = (err.details?.errors as PublishValidationError[] | undefined) ?? [];
          const byNode: Record<string, string[]> = {};
          const flowLevel: string[] = [];
          for (const e of errors) {
            if (e.node_id) (byNode[e.node_id] ??= []).push(e.message);
            else flowLevel.push(e.message);
          }
          onPublishErrors(byNode);
          toast.error(t("Flow failed validation — fix the highlighted nodes."), {
            description: flowLevel.length > 0 ? flowLevel.join(" ") : undefined,
          });
          return;
        }
        showApiError(err);
      },
    });
  };

  const onDisable = () => disable.mutate();

  const canRollback = flow.versions_count > 1 && flow.previous_version_id !== null;
  const onRollback = () => {
    if (!flow.previous_version_id) return;
    rollback.mutate(flow.previous_version_id);
  };

  const busy =
    save.isPending || publish.isPending || disable.isPending || rollback.isPending;
  const optionBusy = busy || sendWhenAssigned.isPending;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
      <div className="flex items-center gap-1">
        <h1 className="text-sm font-semibold text-text">{flow.name}</h1>
        <RenameFollowupFlowButton
          flowId={flowId}
          flowName={flow.name}
          variant="ghost"
          size="icon"
        />
        <FlowStatusBadge status={flow.status} />
        {dirty && (
          <Badge variant="warning" data-testid="dirty-indicator">
            {t("Unsaved changes")}
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* O roteiro de atendimento começa por palavra-gatilho ou roteador (no
            Início do grafo) e encerra quando um humano assume (0397): o gatilho
            de relógio e a política de handoff do follow-up não valem para ele —
            na prova do #1130 esta barra aparecia igual e confundia. */}
        {!fromServiceFlow && <TriggerConfigControl flowId={flowId} triggerConfig={flow.trigger_config} />}

        {!fromServiceFlow && (
          <Select value={flow.handoff_policy} onValueChange={(v) => handoffPolicy.mutate(v as FollowupFlowDetailRow["handoff_policy"])}>
            <SelectTrigger className="w-56" aria-label={t("Handoff policy")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(HANDOFF_LABEL) as Array<keyof typeof HANDOFF_LABEL>).map((k) => (
                <SelectItem key={k} value={k}>
                  {t(HANDOFF_LABEL[k])}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {/* #3974 — a opção do FLUXO, ao lado da política de handoff: o que muda
            é o follow-up PROGRAMADO poder sair com uma pessoa dona da conversa.
            A política de handoff continua valendo para a IA responder. */}
        {!fromServiceFlow && (
          <label
            className="flex items-center gap-2 text-xs text-text"
            title={t(
              "Text steps in this flow still go out when an agent owns the conversation. The AI stays silent in that conversation, and contacts who opted out, are blocked, or are outside the sending window receive nothing.",
            )}
          >
            <Switch
              checked={flow.send_when_assigned === true}
              onCheckedChange={(v) => sendWhenAssigned.mutate(v)}
              disabled={optionBusy}
              aria-label={t("Send even when the conversation is assigned to a person")}
              data-testid="send-when-assigned"
            />
            <span>{t("Send with an assigned conversation")}</span>
          </label>
        )}

        <Button type="button" variant="secondary" size="sm" disabled={!dirty || busy} onClick={onSave}>
          {save.isPending ? t("Saving…") : t("Save")}
        </Button>
        <Button type="button" size="sm" disabled={busy} onClick={onPublish} data-testid="publish-button">
          {publish.isPending ? t("Publishing…") : t("Publish")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || flow.status === "disabled"}
          onClick={onDisable}
        >
          {t("Disable")}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !canRollback}
          onClick={onRollback}
          data-testid="rollback-button"
        >
          {t("Rollback")}
        </Button>
        {onAutoFit && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canAutoFit}
            onClick={onAutoFit}
            data-testid="auto-fit-flow"
          >
            <TreeStructure size={14} aria-hidden className="mr-1" />
            {t("Arrange")}
          </Button>
        )}
        {selection ? (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="text-destructive"
              data-testid="delete-selection"
              onClick={() => setOpenDeleteSelection(true)}
            >
              <Trash size={14} aria-hidden className="mr-1" />
              {selection === "node" ? t("Delete node") : t("Delete edge")}
            </Button>
            <AlertDialog open={openDeleteSelection} onOpenChange={setOpenDeleteSelection}>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {selection === "node" ? t("Delete this node?") : t("Delete this edge?")}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {selection === "node"
                      ? t("This node and the edges connected to it will be deleted. This can't be undone.")
                      : t("The edge between the two nodes will be deleted. This can't be undone.")}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={(e) => {
                      e.preventDefault();
                      setOpenDeleteSelection(false);
                      onDeleteSelection();
                    }}
                  >
                    {t("Delete")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        ) : (
          <DeleteFollowupFlowButton
            flowId={flowId}
            flowName={flow.name}
            redirectToList
            listHref={fromServiceFlow ? "/app/ai/atendimento" : "/app/ai/followups"}
          />
        )}
      </div>
    </div>
  );
}
