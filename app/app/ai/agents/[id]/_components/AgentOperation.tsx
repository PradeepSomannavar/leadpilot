"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { AgentRow } from "@/hooks/ai/useAgent";
export function AgentOperation({ agent, readOnly }: { agent: AgentRow; readOnly?: boolean }) {
  const t = useT(),
    router = useRouter(),
    [busy, setBusy] = useState(false);
  async function change(body: Record<string, unknown>) {
    setBusy(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agent.id}`, body);
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="flex flex-wrap items-center gap-3 rounded-md border p-3"
      aria-label={t("Agent operation")}
    >
      <label className="text-sm max-md:w-full max-md:min-w-0">
        {t("Agent operation")}{" "}
        <select
          className="ml-2 rounded-md border bg-background p-2 max-md:mt-1 max-md:ml-0 max-md:block max-md:w-full max-md:min-h-11"
          aria-label={t("Operation mode")}
          value={agent.operation_mode ?? "automatic"}
          disabled={readOnly || busy}
          onChange={(e) => change({ operation_mode: e.target.value })}
        >
          <option value="assisted">{t("Assisted: review before sending")}</option>
          <option value="automatic">{t("Automatic: reply using the agent's rules")}</option>
        </select>
      </label>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={readOnly || busy || !agent.published_version_id}
        onClick={() => change({ paused_at: agent.paused_at ? null : new Date().toISOString() })}
      >
        {t(agent.paused_at ? "Resume automatic" : "Pause automatic")}
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        {t(
          agent.paused_at
            ? "Automatic paused. The published version was preserved and assistance is still available."
            : "Assisted mode prepares suggestions in the conversation. Only human approval authorizes the send.",
        )}
      </p>
    </section>
  );
}
