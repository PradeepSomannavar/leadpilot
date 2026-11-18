"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { AgentRow } from "@/hooks/ai/useAgent";
import type { CredentialRow } from "@/hooks/ai/useCredentials";
import type { ChannelSessionLite } from "./AgentForm";
export function LegacyRecovery({
  agent,
  channels,
  credentials,
  hasVersion,
  readOnly,
}: {
  agent: AgentRow;
  channels: ChannelSessionLite[];
  credentials: CredentialRow[];
  hasVersion: boolean;
  readOnly?: boolean;
}) {
  const t = useT(),
    router = useRouter(),
    [channel, setChannel] = useState(""),
    [provider, setProvider] = useState(""),
    [model, setModel] = useState(agent.model ?? ""),
    [credential, setCredential] = useState(""),
    [busy, setBusy] = useState(false);
  async function recover() {
    setBusy(true);
    try {
      await apiClient.post(`/api/v1/ai/agents/${agent.id}/reconcile`, {
        channel_id: channel,
        provider,
        model,
        credential_id: credential || null,
      });
      router.refresh();
    } catch (e) {
      showApiError(e);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="space-y-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-4"
      aria-label={t("Recover legacy agent")}
    >
      <h2 className="font-medium">
        {t("This agent needs to finish setup before it can handle conversations.")}
      </h2>
      <p className="text-sm">
        {t(
          "The prompt and knowledge will be preserved. No permission to change deals or the calendar will be added.",
        )}
      </p>
      {hasVersion ? (
        <p className="text-sm">
          {t("A preserved version already exists. Review, test, and publish it using the editor below.")}
        </p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t("Channel")}
              <select
                aria-label={t("Recovery channel")}
                className="mt-1 block w-full rounded-md border bg-background p-2"
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
              >
                <option value="">{t("Choose a channel")}</option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              {t("Provider")}
              <Input
                value={provider}
                placeholder="anthropic"
                onChange={(e) => setProvider(e.target.value)}
              />
            </label>
            <label className="text-sm">
              {t("Model")}
              <Input value={model} onChange={(e) => setModel(e.target.value)} />
            </label>
            <label className="text-sm">
              {t("Credential")}
              <select
                aria-label={t("Recovery credential")}
                className="mt-1 block w-full rounded-md border bg-background p-2"
                value={credential}
                onChange={(e) => setCredential(e.target.value)}
              >
                <option value="">{t("Installation key (if configured)")}</option>
                {credentials
                  .filter((c) => c.provider === provider)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <Button
            type="button"
            disabled={readOnly || busy || !channel || !provider || !model}
            onClick={recover}
          >
            {t(busy ? "Checking settings…" : "Check and publish preserved settings")}
          </Button>
        </>
      )}
    </section>
  );
}
