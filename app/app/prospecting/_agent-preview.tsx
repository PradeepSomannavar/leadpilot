"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import type { CreatedProspectingAgent } from "./_create-agent";

type PreviewResult = {
  final_text?: string | null;
  status: string;
  stub?: boolean;
  impediments?: { code: string; message: string }[];
  /** Não bloqueiam o teste; dizem o que impediria o envio real agora. */
  warnings?: { code: string; message: string }[];
  restrictions?: string[];
  guardrails?: {
    passou: boolean;
    termos: string[];
    naoAvaliados: { gate: string; porque: string }[];
  };
};

export function AgentPreview({
  prepare,
  disabled,
  onBusy,
}: {
  prepare: () => Promise<CreatedProspectingAgent>;
  disabled: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const t = useT();
  const [input, setInput] = useState("");
  const [result, setResult] = useState<PreviewResult | null>(null);
  const [agent, setAgent] = useState<CreatedProspectingAgent | null>(null);
  const [pending, setPending] = useState<"prepare" | "test" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);

  async function test() {
    if (disabled || !input.trim() || submitting.current) return;
    submitting.current = true;
    onBusy(true);
    setPending("prepare");
    setError(null);
    setResult(null);
    try {
      const prepared = await prepare();
      if (!mounted.current) return;
      setAgent(prepared);
      const abort = new AbortController();
      controller.current = abort;
      setPending("test");
      const response = await apiClient.post<{ data: PreviewResult }>(
        `/api/v1/ai/agents/${prepared.agent.id}/versions/${prepared.version_id}/test`,
        { sample_message: input.trim() },
        { timeoutMs: 120_000, signal: abort.signal },
      );
      if (mounted.current && !abort.signal.aborted) setResult(response.data);
    } catch (cause) {
      if (mounted.current)
        setError(
          controller.current?.signal.aborted
            ? t("The wait was interrupted. The test that was already sent may continue with the provider.")
            : cause instanceof Error
              ? cause.message
              : t("We couldn't test the agent."),
        );
    } finally {
      controller.current = null;
      submitting.current = false;
      if (mounted.current) {
        setPending(null);
      }
      onBusy(false);
    }
  }

  return (
    <section aria-label={t("Test as a client")} className="space-y-4 p-4">
      <div>
        <h3 className="font-semibold">{t("Try the conversation before publishing")}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Write as a client. The test uses a paused draft and uses AI credits, without sending messages to your contacts.",
          )}
        </p>
      </div>
      <Label htmlFor="agent-preview-message">{t("Client message for the test")}</Label>
      <Textarea
        id="agent-preview-message"
        value={input}
        maxLength={4000}
        rows={3}
        disabled={!!pending || disabled}
        onChange={(event) => setInput(event.target.value)}
        placeholder={t("I'm interested, but I need to understand how this would help my business.")}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={!!pending || disabled || !input.trim()}
          onClick={() => void test()}
        >
          {pending === "prepare"
            ? t("Preparing draft…")
            : pending === "test"
              ? t("Testing response…")
              : t("Test response")}
        </Button>
        {pending === "test" && (
          <Button type="button" variant="outline" onClick={() => controller.current?.abort()}>
            {t("Stop waiting")}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {result && (
        <div
          className="space-y-3 rounded-xl border bg-muted/30 p-4 text-sm"
          aria-label={t("Simulation result")}
        >
          <p className="font-medium">{t("Test response")}</p>
          <p className="whitespace-pre-wrap">
            {result.final_text || t("The agent didn't produce a response for this message.")}
          </p>
          {result.stub && (
            <p>
              {t("Response from a controlled test provider; no external AI was called.")}
            </p>
          )}
          {result.warnings?.map((item, index) => (
            <p
              key={`${item.code}:${index}`}
              role="status"
              className="text-amber-700 dark:text-amber-400"
            >
              {item.message}
            </p>
          ))}
          {result.impediments?.map((item, index) => (
            <p key={`${item.code}:${index}`} className="text-destructive">
              {item.message}
            </p>
          ))}
          {/* Sem texto, `passou` é false sem termo nenhum: não há o que acusar. */}
          {result.guardrails &&
            !result.guardrails.passou &&
            result.guardrails.termos.length > 0 && (
              <p className="text-destructive">
                {t("Review the response: it contains internal system terms.")}{" "}
                {result.guardrails.termos.join(", ")}
              </p>
            )}
          {!!result.guardrails?.naoAvaliados.length && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">
                {t("Checks that depend on a real conversation")}
              </summary>
              <ul className="mt-2 space-y-1">
                {result.guardrails.naoAvaliados.map((item) => (
                  <li key={item.gate}>{item.porque}</li>
                ))}
              </ul>
            </details>
          )}
          <p className="text-xs text-muted-foreground">
            {t(
              "Each test evaluates one message. Actions on contacts and sends aren't executed in this simulation.",
            )}
          </p>
        </div>
      )}
      {agent && (
        <Link
          className="block text-sm underline"
          href={`/app/ai/agents/${agent.agent.id}#voice-assistant`}
        >
          {t("Set up voice assistant on this draft")}
        </Link>
      )}
    </section>
  );
}
