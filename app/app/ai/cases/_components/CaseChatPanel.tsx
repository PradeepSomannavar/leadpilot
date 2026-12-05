"use client";
/** "DISCUSS THE CASE" — the team's internal query to the AI that opened it. */
import { useId, useState, type ReactNode } from "react";
import { format, type Locale } from "date-fns";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { CitationButton } from "@/components/ai/CitationButton";
import { useCaseChat, useAskCase, type CaseChatMessage } from "@/hooks/ai/useCaseChat";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { failurePhrase } from "@/lib/ai/conversa-do-caso/frases";
import { ApiError } from "@/lib/api/types";
import { ChatCircle, PaperPlaneTilt, Warning } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** The route requires 3 characters; the button enforces the same minimum. */
const MIN_QUESTION_LENGTH = 3;

/** Suggested questions FILL the field and never send it. */
const SUGGESTIONS = [
  "Why didn't the AI resolve this on its own?",
  "What has the client already tried?",
  "What changes if I close this now?",
];

/** Why the respondent is not the agent that opened the case. */
const PERSONA_REASON = {
  sem_agente: "the agent was removed",
  arquivado: "the agent was archived",
  pausado: "the agent is paused",
  despublicado: "the agent has no published version",
} as const;

type KnownReason = keyof typeof PERSONA_REASON;

function isKnownReason(reason: string | null): reason is KnownReason {
  return reason !== null && reason in PERSONA_REASON;
}

export function CaseChatPanel({ caseId }: { caseId: string }) {
  const t = useT();
  const locale = useLocaleDeData();
  const { data, isLoading, error: queryError } = useCaseChat(caseId);
  const ask = useAskCase();
  const [question, setQuestion] = useState("");
  const fieldId = useId();
  const noticeId = useId();

  // The route deliberately merges three refusals into one 404 (a 403 would
  // confirm that the case exists).
  if (queryError instanceof ApiError && queryError.status === 404) {
    return (
      <PanelFrame t={t}>
        <p className="text-sm text-muted-foreground">
          {t(
            "This conversation belongs to someone else. Ask them, or an admin, if you need to follow up.",
          )}
        </p>
      </PanelFrame>
    );
  }

  if (queryError) {
    // Read failure: without knowing the contact's state or whether an AI key
    // exists, the screen does not offer the field. Closed to ACTION, open to
    // INFORMATION.
    return (
      <PanelFrame t={t}>
        <p className="text-sm text-muted-foreground">
          {t("Couldn't open the case conversation right now.")}
        </p>
      </PanelFrame>
    );
  }

  if (isLoading || !data) {
    return (
      <PanelFrame t={t}>
        <Skeleton className="h-16 w-full" />
      </PanelFrame>
    );
  }

  const { mensagens: messages, persona, estado: state } = data;
  const anonymized = state.contato_anonimizado === true;
  const missingAi = state.ia_configurada === false;
  const canAsk = !anonymized && !missingAi;
  const canSend = canAsk && question.trim().length >= MIN_QUESTION_LENGTH && !ask.isPending;

  function sendQuestion() {
    if (!canSend) return;
    ask.mutate(
      { id: caseId, pergunta: question.trim() },
      { onSuccess: () => setQuestion("") },
    );
  }

  const aiName =
    persona?.fonte === "agente_do_caso" && persona.nome
      ? persona.nome
      : t("Organization assistant");

  return (
    <PanelFrame t={t}>
      {persona !== null && persona.fonte !== "agente_do_caso" ? (
        <Banner tom="neutro">
          {t("The AI that opened this case is no longer active.")}{" "}
          {isKnownReason(persona.motivo) ? (
            <>({t(PERSONA_REASON[persona.motivo])}){" "}</>
          ) : null}
          {t(
            "Whoever responds here is the organization's default assistant — it doesn't have that agent's instructions.",
          )}
        </Banner>
      ) : null}

      {state.caso_obsoleto === true ? (
        <Banner tom="aviso">
          {t(
            "The conversation that originated this case has already been closed and reopened. The conversation below may not be the one that generated the case.",
          )}
        </Banner>
      ) : null}

      {/* `null` means UNKNOWN, never `false`: the GET falls back to this when
          the database does not respond. Claiming everything is fine would
          make something up. */}
      {state.caso_obsoleto === null ? (
        <p className="text-xs text-muted-foreground">
          {t("Couldn't check whether the conversation changed.")}
        </p>
      ) : null}

      {state.contato_bloqueado === true ? (
        <Banner tom="neutro">
          {t(
            "This contact asked not to receive messages. You can review the case here, but nothing can be sent to them.",
          )}
        </Banner>
      ) : null}

      {/* This area scrolls, so it needs `tabIndex`; otherwise keyboard users
          cannot reach the history of a case with many questions. */}
      <div
        role="log"
        tabIndex={0}
        aria-live="polite"
        aria-relevant="additions"
        className="flex max-h-[22rem] flex-col gap-3 overflow-y-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent-soft"
      >
      {messages.length === 0 && !ask.isPending ? (
          <div className="flex flex-col gap-2 py-2">
            <p className="text-sm font-medium">{t("Ask before deciding.")}</p>
            {canAsk ? (
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    // `t(s)`, not `s`: a Spanish reader would click a button in
                    // Spanish and see the field fill in Portuguese.
                    onClick={() => setQuestion(t(s))}
                    className="rounded-sm border border-border px-3 py-1.5 text-left text-xs text-text transition-colors hover:border-accent hover:text-accent"
                  >
                    {t(s)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {messages.map((message) => (
          <MessageBubble key={message.id} mensagem={message} nomeDaIa={aiName} locale={locale} t={t} />
        ))}

        {ask.isPending ? <Thinking t={t} /> : null}
      </div>

      {/* F3 (#1869): library excerpts related to the latest question. They are
          not the source of the answer—the model does not receive them—and the
          label makes that clear. They come back in the POST response (polling
          reads only the database, which does not store the list, avoiding a
          migration). They remain visible while switching messages, but
          disappear on a full page reload; the answer remains readable.
          `length > 0` is the threshold: no excerpts, no button. Use `?.`
          because replaying the same `turn_id` returns no `citacoes`. */}
      {ask.data?.citacoes?.length ? (
        <div className="flex items-center gap-2">
          <CitationButton citations={ask.data.citacoes ?? []} messageId={ask.data.turn_id} />
          <span className="text-xs text-muted-foreground">
            {t("Library excerpts related to the question.")}
          </span>
        </div>
      ) : null}

      {ask.error ? <QuestionError erro={ask.error} t={t} /> : null}

      {anonymized ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "This contact was anonymized at their request. The AI doesn't answer about cases with an anonymized contact.",
          )}
        </p>
      ) : null}

      {/* Without an AI key, a field that always ends in a red error bubble is
          worse than no field: it wastes a click without saying where to
          configure one. This is the state of every fresh installation. */}
      {missingAi ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted-foreground">
            {t(
              "No AI provider is configured. Ask an admin to configure it in AI › Providers.",
            )}
          </p>
          <a className="text-sm text-accent underline underline-offset-2" href="/app/ai/providers">
            {t("Open AI › Providers")}
          </a>
        </div>
      ) : null}

      {canAsk ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={fieldId} className="text-xs font-medium text-muted-foreground">
            {t("Your question for the AI")}
          </label>
          <Textarea
            id={fieldId}
            data-testid="case-chat-campo"
            aria-describedby={noticeId}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(event) => {
              // A question often has two sentences, so `Enter` alone adds a
              // line break.
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                sendQuestion();
              }
            }}
            placeholder={t("Ask the AI about this case…")}
            rows={2}
          />
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {t("Ctrl + Enter sends. Enter adds a line break.")}
            </p>
            <Button data-testid="case-chat-enviar" disabled={!canSend} onClick={sendQuestion}>
              <PaperPlaneTilt aria-hidden />
              {ask.isPending ? t("Asking…") : t("Ask")}
            </Button>
          </div>
        </div>
      ) : null}

      {/* A thread refreshes by polling, not by push. Without this line, two
          attendants on the same case think the other has not asked yet. */}
      <p id={noticeId} className="text-xs text-muted-foreground">
        {t("Your colleagues' questions appear here within a few seconds.")}
      </p>
    </PanelFrame>
  );
}

/** Panel shell, matching the visual grammar of the adjacent `CaseReplyPanel`. */
function PanelFrame({ t, children }: { t: (s: string) => string; children: ReactNode }) {
  return (
    <section
      data-testid="case-chat"
      className="flex flex-col gap-3 rounded-lg border border-border p-4"
    >
      <div className="flex items-center gap-2">
        <ChatCircle weight="duotone" aria-hidden className="size-4 text-accent" />
        <h3 className="text-sm font-semibold">{t("Discuss the case")}</h3>
      </div>
      {/* Prevent the failure mode "the AI already notified the customer."
          Keep this notice persistent: a notice that disappears is a notice
          nobody reads. */}
      <p className="text-xs text-muted-foreground">
        {t(
          "Internal conversation. The client doesn't see any of this, and the AI here doesn't send messages or change the case.",
        )}
      </p>
      {children}
    </section>
  );
}

/** AI-side pending state: dots and a message. */
function Thinking({ t }: { t: (s: string) => string }) {
  return (
    <div className="flex items-center gap-2 self-start rounded-sm border-l-2 border-accent bg-accent-soft px-3 py-2">
      <span aria-hidden className="flex items-center gap-1">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            style={{ animationDelay: `${delay}ms` }}
            className="size-1.5 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
          />
        ))}
      </span>
      <span className="text-xs text-muted-foreground">{t("The AI is reading the case…")}</span>
    </div>
  );
}

function Banner({ tom: tone, children }: { tom: "neutro" | "aviso"; children: ReactNode }) {
  return (
    <p
      className={cn(
        "rounded-sm px-3 py-2 text-xs",
        tone === "aviso" ? "bg-warning-bg text-text" : "bg-accent-soft text-text",
      )}
    >
      {children}
    </p>
  );
}

function MessageBubble({
  mensagem: message,
  nomeDaIa: aiName,
  locale,
  t,
}: {
  mensagem: CaseChatMessage;
  nomeDaIa: string;
  locale: Locale;
  t: (s: string) => string;
}) {
  const isAi = message.author_kind === "ai";
  const failed = message.body === null && message.error_code !== null;

  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-sm px-3 py-2",
        failed
          ? "border border-destructive/40"
          : isAi
            ? "border-l-2 border-accent bg-accent-soft"
            : "self-end border border-border bg-surface-elevated",
      )}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {failed ? <Warning aria-hidden className="size-3 text-destructive" /> : null}
        {/* The agent name comes from the database and does NOT go through
            `t()`: translating the name an operator entered would rewrite
            their data. */}
        <span>{isAi ? aiName : t("Team question")}</span>
        <time dateTime={message.created_at} className="font-mono">
          {format(new Date(message.created_at), "HH:mm", { locale })}
        </time>
      </div>
      <MessageBody mensagem={message} t={t} />
    </div>
  );
}

function MessageBody({ mensagem: message, t }: { mensagem: CaseChatMessage; t: (s: string) => string }) {
  if (message.body !== null) {
    // Plain text, never markup—see this file's header.
    return <p className="whitespace-pre-wrap text-sm">{message.body}</p>;
  }
  if (message.error_code !== null) {
    // Show the reason as a sentence, never the code: `llm_not_configured` is
    // an enum, not useful information for someone deciding the case.
    return <p className="text-sm">{t(failurePhrase(message.error_code))}</p>;
  }
  if (message.redacted_at !== null) {
    // The LGPD cascade cleared the body. An empty bubble would look like a bug.
    return (
      <p className="text-sm text-muted-foreground">{t("Message deleted at the contact's request.")}</p>
    );
  }
  return null;
}

function QuestionError({ erro: error, t }: { erro: unknown; t: (s: string) => string }) {
  const apiError = error instanceof ApiError ? error : null;
  // The route's 429 addresses the operator ("Too many questions"); this
  // message addresses the person who asked and tells them when to try again.
  const text =
    apiError === null
      ? t(failurePhrase(null))
      : apiError.code === "rate_limited"
        ? t("You've asked too many questions in a row. Try again in a minute.")
        : // The route already translated this into the organization's
          // language and has context no generic message here could provide.
          apiError.message;

  return (
    <div className="flex flex-col gap-1 rounded-sm border border-destructive/40 px-3 py-2">
      <p className="text-sm">{text}</p>
      {apiError !== null && apiError.code !== "rate_limited" ? (
        // Keep the identifier as an attachment, not the message: readers may
        // not know what a UUID is, but the installer knows what to do with it.
        <p className="text-xs text-muted-foreground">
          <code className="font-mono">{apiError.requestId}</code>
        </p>
      ) : null}
    </div>
  );
}
