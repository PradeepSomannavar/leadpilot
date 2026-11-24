"use client";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  useCloseCaseWithoutReply,
  useReplyCase,
  type CaseStatus,
} from "@/hooks/ai/useCases";
import {
  CASE_ACTIONS,
  CASE_CLOSE_WITHOUT_REPLY,
  CASE_REPLY_DISABLED_REASON,
  type CasePanelAction,
} from "@/lib/ai/case-copy";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";

/**
 * Human actions on an open case (spec 15 §9): the three in `.../reply` and,
 * since #3810, the one that closes the case WITHOUT notifying the customer
 * (`.../close`).
 */
export function CaseReplyPanel({ caseId, status }: { caseId: string; status: CaseStatus }) {
  const t = useT();
  // Deliberately do not preselect an action: they have very different effects
  // (two CLOSE the case), and there is no undo.
  const [action, setAction] = useState<CasePanelAction | null>(null);
  const [body, setBody] = useState("");
  const reply = useReplyCase();
  const closeWithoutReply = useCloseCaseWithoutReply();

  const disabled = status !== "awaiting_human";
  const disabledReason = CASE_REPLY_DISABLED_REASON[status];
  const withoutNotice = action === CASE_CLOSE_WITHOUT_REPLY.action;
  const pending = reply.isPending || closeWithoutReply.isPending;
  const canSubmit = !disabled && action !== null && body.trim().length > 0 && !pending;

  function clear() {
    setBody("");
    setAction(null);
  }

  function handleSubmit() {
    if (action === null) return;
    // #3810: this note is REQUIRED (the server returns 400 without it). It is
    // not sent to the customer; it appears in the timeline for case viewers.
    if (action === CASE_CLOSE_WITHOUT_REPLY.action) {
      closeWithoutReply.mutate(
        { id: caseId, note: body.trim() },
        {
          onSuccess: () => {
            toast.success(t("Case closed. The customer didn't receive a message."));
            clear();
          },
          onError: (err) => showApiError(err),
        },
      );
      return;
    }
    reply.mutate(
      { id: caseId, action, body: body.trim() },
      {
        onSuccess: (result) => {
          if (result.delivery === "service_stale") toast.info(t("Response recorded; not forwarded because the conversation changed. Review the conversation."));
          else toast.success(t("Response recorded for processing."));
          clear();
        },
        onError: (err) => showApiError(err),
      },
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-semibold">{t("What do you want to do?")}</h3>
      {disabled ? <p className="text-xs text-muted-foreground">{disabledReason ? t(disabledReason) : null}</p> : null}

      <div className="flex flex-col gap-2" role="radiogroup" aria-label={t("What do you want to do?")}>
        {[...CASE_ACTIONS, CASE_CLOSE_WITHOUT_REPLY].map((opt) => (
          <button
            key={opt.action}
            type="button"
            role="radio"
            disabled={disabled}
            aria-checked={action === opt.action}
            onClick={() => setAction(opt.action)}
            className={cn(
              "rounded-sm border p-3 text-left transition-colors",
              action === opt.action ? "border-accent bg-accent-soft" : "border-border hover:border-border-strong",
              disabled && "cursor-not-allowed opacity-55",
            )}
          >
            <p className="text-sm font-medium">{t(opt.label)}</p>
            <p className="text-xs text-muted-foreground">{t(opt.help)}</p>
          </button>
        ))}
      </div>

      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        disabled={disabled}
        placeholder={
          withoutNotice
            ? t("Write why this case no longer needs a reply (the customer doesn't receive this note).")
            : t("Write your response for the AI...")
        }
        rows={3}
      />
      {!disabled && action === null ? (
        <p className="text-xs text-muted-foreground">{t("Choose one of the options above to send.")}</p>
      ) : null}
      {withoutNotice ? (
        <p className="text-xs text-muted-foreground">
          {t("The note is required and stays only on the case. Nothing is sent to the customer.")}
        </p>
      ) : null}
      <Button onClick={handleSubmit} disabled={!canSubmit}>
        {pending
          ? t("Sending...")
          : withoutNotice
            ? t("Close case")
            : t("Send")}
      </Button>
    </div>
  );
}
