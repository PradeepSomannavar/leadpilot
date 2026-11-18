"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { randomId } from "@/lib/random-id";
import type { CampaignConfig } from "@/lib/prospecting/schema";
import {
  prospectingAgentSetupSchema,
  type ProspectingAgentSetupInput,
} from "@/lib/prospecting/agent-setup-schema";
import { agentChatDraftSchema, type AgentChatResponse } from "@/lib/prospecting/agent-chat-schema";
import type { AgentSessionResponse } from "@/lib/prospecting/agent-session-schema";
import { useT } from "@/hooks/i18n/useT";
import { useAgentSetupSession } from "./_use-agent-session";
import { AgentSetupSummary } from "./_agent-summary";
import { AgentPreview } from "./_agent-preview";

type AgentSetup = Omit<
  ProspectingAgentSetupInput,
  "request_id" | "campaign_id" | "enable_router_continuity"
>;
export type CreatedProspectingAgent = {
  agent: { id: string; name: string };
  version_id: string;
  model_label: string;
};
type Props = {
  campaign: { id: string; name: string };
  config: CampaignConfig;
  channels: {
    id: string;
    display_name: string | null;
    phone_number: string | null;
    status: string;
  }[];
  stages: { id: string; name: string; pipeline_id: string; pipeline_name: string }[];
  onCreated: (
    campaignId: string,
    result: CreatedProspectingAgent,
    config: AgentSetup,
  ) => Promise<void>;
};

/** Configuration stays a proposal until explicit publication. Tests use a paused draft. */
export function ProspectingAgentBuilder(props: Props) {
  const t = useT();
  const store = useAgentSetupSession(props.campaign.id);
  const { session } = store;
  const [pending, setPending] = useState<"chat" | "create" | "prepare" | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [mode, setMode] = useState<"configure" | "preview">("configure");
  const [error, setError] = useState<string | null>(null);
  const [failedTurn, setFailedTurn] = useState(false);
  const [pendingText, setPendingText] = useState("");
  const submitting = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const completed = useRef<string | null>(null);
  const mounted = useRef(true);
  const onCreated = useRef(props.onCreated);
  useEffect(() => {
    onCreated.current = props.onCreated;
  }, [props.onCreated]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [session?.messages.length, pendingText, pending]);
  useEffect(() => {
    if (!session?.completed || !session.attempt || completed.current === session.completed.agent.id)
      return;
    completed.current = session.completed.agent.id;
    void onCreated.current(props.campaign.id, session.completed, session.attempt).catch((cause) => {
      completed.current = null;
      setError(
        cause instanceof Error ? cause.message : "Não foi possível selecionar o agente salvo.",
      );
    });
  }, [props.campaign.id, session]);

  const draft = session?.draft ?? {};
  const channel = props.channels.find(
    (item) => item.id === draft.channel_session_id && item.status === "WORKING",
  );
  const pipeline = props.stages.find((item) => item.pipeline_id === draft.pipeline_id);
  const initialStage = props.stages.find((item) => item.id === draft.stage_id);
  const qualifiedStage = props.stages.find((item) => item.id === draft.qualified_stage_id);
  const ready =
    !!session?.ready &&
    !!channel &&
    !!pipeline &&
    !!initialStage &&
    !!qualifiedStage &&
    initialStage.pipeline_id === draft.pipeline_id &&
    qualifiedStage.pipeline_id === draft.pipeline_id &&
    draft.stage_id !== draft.qualified_stage_id &&
    !failedTurn;
  const busy = !!pending || previewBusy;
  const locked = busy || !!session?.uncertain || !!store.error;
  const recoveringPreparation = !!session?.uncertain && session.attempt_action !== "publish";

  async function send(value?: string) {
    const content = (value ?? store.current.current?.input ?? "").trim();
    if (submitting.current || previewBusy || !content || session?.uncertain || store.error) return;
    submitting.current = true;
    setPending("chat");
    setPendingText(content);
    setError(null);
    setFailedTurn(false);
    const abort = new AbortController();
    controller.current = abort;
    try {
      store.change({
        attempt: undefined,
        attempt_action: undefined,
        prepared: undefined,
        uncertain: false,
      });
      await store.flush();
      const current = store.current.current!;
      const chatDraft = { ...current.draft };
      if (!current.messages.length) {
        // Carry valid work from the manual alternative into the first chat turn.
        for (const field of [
          "instruction",
          "qualification",
          "channel_session_id",
          "pipeline_id",
          "stage_id",
          "qualified_stage_id",
        ] as const) {
          const value = props.config[field];
          if (
            !chatDraft[field] &&
            value &&
            agentChatDraftSchema.safeParse({ [field]: value }).success
          )
            chatDraft[field] = value;
        }
      }
      const previous =
        current.messages.at(-1)?.role === "user" ? current.messages.slice(0, -1) : current.messages;
      const messages = [...previous, { role: "user" as const, content }].slice(-24);
      while (
        messages.length > 1 &&
        messages.reduce((total, message) => total + message.content.length, 0) > 24000
      )
        messages.shift();
      const response = await apiClient.post<{ data: AgentChatResponse & AgentSessionResponse }>(
        "/api/v1/prospecting/agents/chat",
        {
          campaign_id: props.campaign.id,
          messages,
          draft: chatDraft,
          revision: store.revision.current,
        },
        { timeoutMs: 120_000, signal: abort.signal },
      );
      if (mounted.current && !abort.signal.aborted) store.accept(response.data);
    } catch (cause) {
      if (mounted.current) {
        try {
          await store.reload();
          store.change({
            input: content,
            attempt: undefined,
            attempt_action: undefined,
            prepared: undefined,
          });
          await store.flush();
        } catch {
          /* The persistence hook displays its actionable error. */
        }
        setFailedTurn(true);
        setError(
          abort.signal.aborted
            ? t("Response interrupted. Your message was kept so you can try again.")
            : cause instanceof Error
              ? cause.message
              : t("We couldn't continue the conversation."),
        );
      }
    } finally {
      submitting.current = false;
      controller.current = null;
      if (mounted.current) {
        setPending(null);
        setPendingText("");
      }
    }
  }

  async function saveAttempt(action: "prepare" | "publish") {
    await store.flush();
    const current = store.current.current!;
    const payload = {
      ...current.draft,
      campaign_id: props.campaign.id,
      enable_router_continuity: current.needs_continuity && current.enable_router_continuity,
    };
    const previous = current.attempt;
    const changed =
      previous &&
      Object.entries(payload).some(
        ([key, value]) =>
          key !== "enable_router_continuity" &&
          previous[key as keyof ProspectingAgentSetupInput] !== value,
      );
    const attempt = prospectingAgentSetupSchema.parse({
      ...payload,
      request_id: previous && (!changed || current.uncertain) ? previous.request_id : randomId(),
    });
    store.change({ attempt, attempt_action: action, uncertain: true });
    await store.flush();
    return attempt;
  }

  async function recoverMutation(cause: unknown) {
    const knownRejection =
      cause instanceof ApiError &&
      cause.status >= 400 &&
      cause.status < 500 &&
      cause.status !== 409 &&
      !cause.details?.agent_id;
    try {
      await store.reload();
      if (knownRejection) {
        store.change({ uncertain: false });
        await store.flush();
      }
    } catch {
      /* Preserve the stable attempt for a later authoritative reload. */
    }
  }

  async function prepare(): Promise<CreatedProspectingAgent> {
    if (!ready || store.error || (session?.uncertain && session.attempt_action === "publish"))
      throw new Error(
        t("Complete the setup and recover any pending publish before testing."),
      );
    try {
      const attempt = await saveAttempt("prepare");
      const result = await apiClient.post<{ data: CreatedProspectingAgent }>(
        "/api/v1/prospecting/agents/prepare",
        attempt,
      );
      await store.reload();
      return result.data;
    } catch (cause) {
      await recoverMutation(cause);
      throw cause;
    }
  }

  async function recoverPreparation() {
    if (submitting.current || previewBusy || store.error) return;
    submitting.current = true;
    setPending("prepare");
    setError(null);
    try {
      await prepare();
      if (mounted.current) setMode("preview");
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error ? cause.message : t("We couldn't recover the draft."),
        );
    } finally {
      submitting.current = false;
      if (mounted.current) setPending(null);
    }
  }

  async function create() {
    if (
      !session ||
      recoveringPreparation ||
      !ready ||
      submitting.current ||
      previewBusy ||
      session.input.trim() ||
      store.error ||
      (session.needs_continuity && !session.enable_router_continuity)
    )
      return;
    submitting.current = true;
    setPending("create");
    setError(null);
    try {
      const attempt = await saveAttempt("publish");
      const result = await apiClient.post<{ data: CreatedProspectingAgent }>(
        "/api/v1/prospecting/agents",
        attempt,
      );
      completed.current = result.data.agent.id;
      await props.onCreated(props.campaign.id, result.data, attempt);
    } catch (cause) {
      await recoverMutation(cause);
      if (mounted.current)
        setError(cause instanceof Error ? cause.message : t("We couldn't publish the agent."));
    } finally {
      submitting.current = false;
      if (mounted.current) setPending(null);
    }
  }

  if (!session)
    return (
      <div className="p-5" role={store.error ? "alert" : "status"}>
        {store.error || t("Loading your conversation…")}
        {store.error && (
          <Button
            className="ml-3"
            variant="outline"
            onClick={() => void store.reload().catch(() => {})}
          >
            {t("Reload saved conversation")}
          </Button>
        )}
      </div>
    );

  const suggestions = session.choices.length
    ? session.choices
    : session.messages.length
      ? []
      : [
          {
            label: t("Qualify prospects"),
            value: t(
              "I want to build an agent to uncover the client's problem and qualify prospects.",
            ),
          },
          {
            label: t("Schedule a conversation"),
            value: t(
              "I want the agent to understand the need and invite the client to a conversation with the team.",
            ),
          },
        ];
  return (
    <section aria-label={t("Configuration via conversation")} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">{t("Let's build your agent")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Tell us what you want to achieve. The summary updates as you make choices.")}
          </p>
        </div>
        <span role="status" className="text-xs text-muted-foreground">
          {store.saving
            ? t("Saving…")
            : store.error
              ? t("Conversation with unsaved changes")
              : t("Conversation saved in the CRM")}
        </span>
      </div>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(240px,1fr)]">
        <div className="min-w-0 overflow-hidden rounded-xl border">
          <div
            className="flex gap-2 border-b p-2"
            role="group"
            aria-label={t("Assistant mode")}
          >
            <Button
              type="button"
              size="sm"
              variant={mode === "configure" ? "secondary" : "ghost"}
              disabled={busy}
              aria-pressed={mode === "configure"}
              onClick={() => setMode("configure")}
            >
              {t("Configure by chatting")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={mode === "preview" ? "secondary" : "ghost"}
              disabled={
                busy ||
                !ready ||
                !!session.input.trim() ||
                !!store.error ||
                (session.uncertain && session.attempt_action === "publish")
              }
              aria-pressed={mode === "preview"}
              onClick={() => setMode("preview")}
            >
              {t("Test as a client")}
            </Button>
          </div>
          {mode === "configure" ? (
            <>
              <div
                ref={transcript}
                className="max-h-[460px] min-h-56 space-y-4 overflow-y-auto p-4"
                role="log"
                aria-label={t("Conversation to create an agent")}
                aria-live="polite"
              >
                <div className="mr-5 rounded-xl rounded-tl-sm bg-muted p-3 text-sm">
                  <p className="mb-1 text-xs font-medium text-muted-foreground">
                    {t("Setup assistant")}
                  </p>
                  <p>
                    {t("What do you offer, and what do you want to find out when talking with these businesses?")}
                  </p>
                </div>
                {session.messages.map((message, index) => (
                  <div
                    key={index}
                    className={
                      message.role === "user"
                        ? "ml-5 rounded-xl rounded-tr-sm bg-primary p-3 text-sm text-primary-foreground"
                        : "mr-5 rounded-xl rounded-tl-sm bg-muted p-3 text-sm"
                    }
                  >
                    <p className="mb-1 text-xs font-medium opacity-70">
                      {message.role === "user" ? t("You") : t("Setup assistant")}
                    </p>
                    <p className="break-words whitespace-pre-wrap">{message.content}</p>
                  </div>
                ))}
                {pendingText && session.messages.at(-1)?.content !== pendingText && (
                  <div className="ml-5 rounded-xl bg-primary p-3 text-sm text-primary-foreground">
                    <p className="break-words whitespace-pre-wrap">{pendingText}</p>
                  </div>
                )}
                {pending === "chat" && (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-2 text-sm text-muted-foreground"
                  >
                    <span>{t("Organizing your choices and preparing the next question…")}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => controller.current?.abort()}
                    >
                      {t("Cancel reply")}
                    </Button>
                  </div>
                )}
                {!locked && suggestions.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {suggestions.map((choice, index) => (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-auto py-2 text-left whitespace-normal"
                        key={`${index}:${choice.value}`}
                        onClick={() => void send(choice.value)}
                      >
                        {choice.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <form
                className="space-y-3 border-t p-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <Label htmlFor="agent-builder-message" className="sr-only">
                  {t("Message to configure the agent")}
                </Label>
                <Textarea
                  id="agent-builder-message"
                  rows={2}
                  maxLength={3000}
                  placeholder={t("Tell us what you want the agent to do…")}
                  value={session.input}
                  disabled={locked}
                  onChange={(event) => store.change({ input: event.target.value })}
                />
                <div className="flex justify-end">
                  <Button type="submit" disabled={locked || !session.input.trim()}>
                    {pending === "chat" ? t("Preparing response…") : t("Send message")}
                  </Button>
                </div>
              </form>
            </>
          ) : (
            <AgentPreview
              key={JSON.stringify(draft)}
              prepare={prepare}
              disabled={
                !!store.error ||
                !!pending ||
                !!session.input.trim() ||
                (session.uncertain && session.attempt_action === "publish")
              }
              onBusy={setPreviewBusy}
            />
          )}
        </div>
        <AgentSetupSummary
          draft={{ ...draft, name: draft.name || props.campaign.name }}
          channel={channel?.display_name ?? channel?.phone_number}
          pipeline={pipeline?.pipeline_name}
          initialStage={initialStage?.name}
          qualifiedStage={qualifiedStage?.name}
        >
          {session.prepared && (
            <p className="text-xs text-muted-foreground">
              {t("Draft saved and paused. You can test and adjust it before publishing.")}
            </p>
          )}
          {ready && (
            <>
              {session.needs_continuity && (
                <label className="flex items-start gap-2 rounded-lg border bg-background p-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={session.enable_router_continuity}
                    disabled={busy || !!session.uncertain || !!store.error}
                    onChange={(event) =>
                      store.change({ enable_router_continuity: event.target.checked })
                    }
                  />
                  <span>
                    <span className="block font-medium">
                      {t("Keep the agent's continuity on this channel")}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {t(
                        "Continue with the same agent, unless the topic changes or it's transferred. This setting applies to conversations on this channel.",
                      )}
                    </span>
                  </span>
                </label>
              )}
              <p className="text-xs text-muted-foreground">
                {t(
                  "Once published, the agent will be able to handle messages received on this channel. Prospecting only starts when you launch the campaign.",
                )}
              </p>
              <Button
                type="button"
                className="h-auto w-full py-2 whitespace-normal"
                disabled={
                  busy ||
                  !!session.input.trim() ||
                  !!store.error ||
                  (!recoveringPreparation &&
                    session.needs_continuity &&
                    !session.enable_router_continuity)
                }
                onClick={() => void (recoveringPreparation ? recoverPreparation() : create())}
              >
                {pending === "create"
                  ? t("Publishing agent…")
                  : pending === "prepare"
                    ? t("Recovering draft…")
                    : recoveringPreparation
                      ? t("Recover test draft")
                      : session.uncertain
                        ? t("Recover agent creation")
                        : t("Publish and use agent")}
              </Button>
            </>
          )}
          {session.prepared && (
            <Link
              className="block text-xs underline"
              href={`/app/ai/agents/${session.prepared.agent.id}#voice-assistant`}
            >
              {t("Set up voice assistant")}
            </Link>
          )}
        </AgentSetupSummary>
      </div>
      {(error || store.error || session.uncertain) && (
        <div role="alert" className="space-y-2 rounded-lg border border-destructive/50 p-3 text-sm">
          {(error || store.error) && <p>{error || store.error}</p>}
          {session.uncertain && (
            <p>
              {t(
                "The last creation still needs confirmation. Recover the same request to avoid creating another agent.",
              )}
            </p>
          )}
          {failedTurn && !store.error && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void send()}
            >
              {t("Try again")}
            </Button>
          )}
          {store.error && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void store.reload().catch(() => {})}
            >
              {t("Reload saved conversation")}
            </Button>
          )}
          {session.uncertain && !ready && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void store.reload().catch(() => {})}
            >
              {t("Check saved creation")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
