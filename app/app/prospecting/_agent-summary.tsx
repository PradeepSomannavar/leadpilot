"use client";

import type { ReactNode } from "react";
import { useT } from "@/hooks/i18n/useT";
import type { AgentChatDraft } from "@/lib/prospecting/agent-chat-schema";

export function AgentSetupSummary({
  draft,
  channel,
  pipeline,
  initialStage,
  qualifiedStage,
  children,
}: {
  draft: AgentChatDraft;
  channel?: string | null;
  pipeline?: string;
  initialStage?: string;
  qualifiedStage?: string;
  children?: ReactNode;
}) {
  const t = useT();
  const fields = [
    [t("How it will approach"), draft.instruction],
    [t("When to qualify"), draft.qualification],
    [t("Outbound connection"), channel],
    [t("Pipeline"), pipeline],
    [t("Initial stage"), initialStage],
    [t("Qualified stage"), qualifiedStage],
  ];
  const filled = fields.filter(([, value]) => !!value).length;
  return (
    <section
      aria-label={t("Agent summary")}
      className="min-w-0 space-y-4 rounded-xl border bg-muted/20 p-4 text-sm"
    >
      <div>
        <p className="text-xs font-medium text-muted-foreground">
          {filled === fields.length
            ? t("Ready to test and publish")
            : t("Your agent is taking shape")}
        </p>
        <h3 className="mt-1 text-lg font-semibold break-words">{draft.name || t("New agent")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {filled} {t("of")} {fields.length} {t("settings filled in")}
        </p>
      </div>
      <dl className="space-y-3">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt className="font-medium">{label}</dt>
            <dd className="mt-1 break-words whitespace-pre-wrap text-muted-foreground">
              {value || t("Let's define it in the conversation")}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {t("Permissions: look up contacts and update deals in the selected pipeline.")}
      </p>
      {children}
    </section>
  );
}
