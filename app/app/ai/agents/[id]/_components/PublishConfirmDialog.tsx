"use client";
import * as React from "react";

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
import { useT } from "@/hooks/i18n/useT";

import { CONVERSATION_PROVIDERS } from "@/lib/ai/points/provedores";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  draft: AgentVersionRow;
  published: AgentVersionRow | null;
  onConfirm: () => void;
  isPending: boolean;
}

function compareArrays(prev: string[], next: string[]) {
  const added = next.filter((x) => !prev.includes(x));
  const removed = prev.filter((x) => !next.includes(x));
  return { added, removed };
}

/** `openai` → "OpenAI (GPT)". */
function providerLabel(id: string): string {
  return CONVERSATION_PROVIDERS.find((p) => p.id === id)?.rotulo ?? id;
}

export function PublishConfirmDialog({
  open,
  onOpenChange,
  draft,
  published,
  onConfirm,
  isPending,
}: Props) {
  const t = useT();
  const toolDifferences = compareArrays(published?.tool_ids ?? [], draft.tool_ids);
  const promptDeltaChars =
    draft.system_prompt.length - (published?.system_prompt.length ?? 0);
  const modelChanged = !published || draft.model !== published.model;
  const providerChanged = !published || draft.provider !== published.provider;

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("Publish v")}
            {draft.version_number}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {published ? (
              <>
                {t("This version will become the active one in conversations. The current version (")}
                {`v${published.version_number}`}
                {t(") stays saved in the history, but stops handling conversations.")}
              </>
            ) : (
              t("This version will become the active one in conversations. It's the first publication of this agent.")
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-2 rounded-md border border-border/60 p-3 text-xs">
          {providerChanged ? (
            <p>
              <strong>{t("Company:")}</strong>{" "}
              {published
                ? `${providerLabel(published.provider)} → ${providerLabel(draft.provider)}`
                : providerLabel(draft.provider)}
            </p>
          ) : null}
          {modelChanged ? (
            <p>
              <strong>{t("Model:")}</strong>{" "}
              {published ? `${published.model} → ${draft.model}` : draft.model}
            </p>
          ) : null}
          {toolDifferences.added.length > 0 ? (
            <p>
              <strong>{t("Tools added:")}</strong> {toolDifferences.added.join(", ")}
            </p>
          ) : null}
          {toolDifferences.removed.length > 0 ? (
            <p>
              <strong>{t("Tools removed:")}</strong> {toolDifferences.removed.join(", ")}
            </p>
          ) : null}
          <p>
            <strong>{t("Prompt:")}</strong>{" "}
            {promptDeltaChars > 0
              ? `${promptDeltaChars} ${t("more characters")}`
              : promptDeltaChars < 0
                ? `${Math.abs(promptDeltaChars)} ${t("fewer characters")}`
                : t("no change")}
          </p>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} disabled={isPending}>
            {isPending ? t("Publishing…") : `${t("Publish v")}${draft.version_number}`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
