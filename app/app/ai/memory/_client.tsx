"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import * as React from "react";
import { toast } from "sonner";

import { Accordion, AccordionItem } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Archive, ArrowsClockwise, Plus } from "@/lib/ui/icons";
import { usePermission } from "@/hooks/auth/AuthProvider";
import {
  useOrgMemory,
  usePublishOrgMemory,
  useCreateOrgMemoryEntry,
  useSetOrgMemoryEntryStatus,
  useSetOrgMemoryEntryValidity,
  useOrgMemoryVersion,
  type OrgMemoryState,
  type OrgMemoryVersionMeta,
  type OrigemDaMemoria,
} from "@/hooks/ai/useOrgMemory";
import { useT } from "@/hooks/i18n/useT";
import { countPayloadTokens } from "@/lib/ai/estimativa-de-tokens";
import { entradasVigentes, renderOrgMemory } from "@/lib/agent-engine/agent/org-memory";
import {
  definirLimiteDoPesoDaMemoria,
  type ErroLimiteDoPeso,
} from "@/app/actions/settings/definirLimiteDoPesoDaMemoria";
import {
  LIMITE_MAXIMO_DO_PESO_DA_MEMORIA,
  LIMITE_MINIMO_DO_PESO_DA_MEMORIA,
  LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA,
} from "@/lib/schemas/settings";

/** Which page reads failed, as opposed to returning empty results. */
export interface FalhasDeLeitura {
  /** The active-version pointer or the version it points to could not be read. */
  documento: boolean;
  /** The version history could not be read. */
  versoes: boolean;
  /** The learned entries could not be read. */
  aprendizados: boolean;
}

interface Props {
  initialState: OrgMemoryState;
  /**
   * What the page could not read, not what was missing.
   * Optional: when the caller omits failures, assume there were none.
   */
  falhasDeLeitura?: FalhasDeLeitura;
  /** `YYYY-MM-DD` in the organization's time zone, as used by the runtime to check expiry. */
  hoje: string;
  /** The memory size warning threshold for this organization (`limiteDoPesoDaMemoria`). */
  limiteDoAviso: number;
  /**
   * Who can change the limit, determined on the server using the same rule as
   * `definirLimiteDoPesoDaMemoria`, not the broader `usePermission` check.
   */
  podeEditarOLimite: boolean;
}

/**
 * Memory size in tokens, calculated as in the runtime: `renderOrgMemory` on
 * the text and active, unexpired entries (`entradasVigentes`, in the organization's time zone).
 */
export function pesoDaMemoriaEmTokens(
  content: string,
  entries: OrgMemoryState["entries"],
  today: string,
): number {
  return countPayloadTokens(
    renderOrgMemory({
      content: content.trim() === "" ? null : content,
      entries: entradasVigentes(
        entries.filter((e) => e.status === "active"),
        today,
      ),
    }),
  );
}

/** Show character and token counts and an informational warning above the size threshold. */
export function PesoDaMemoria({
  content,
  entries,
  hoje: today,
  limite: limit,
}: {
  content: string;
  entries: OrgMemoryState["entries"];
  hoje: string;
  limite: number;
}) {
  const t = useT();
  const tokens = pesoDaMemoriaEmTokens(content, entries, today);
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground" data-testid="memoria-peso">
        {content.length} {t("characters")} · ≈{tokens} {t("tokens")}
      </span>
      {tokens > limit ? (
        <p className="text-xs text-warning-fg" data-testid="memoria-peso-aviso">
          {t(
            "This text goes in full into every reply from every agent, read several times per message. A rule that applies to a single agent works better in that agent's prompt; anything with a deadline can become a learning with an expiry date.",
          )}
        </p>
      ) : null}
    </div>
  );
}

const LIMIT_ERRORS: Record<ErroLimiteDoPeso, string> = {
  invalido: "Use a whole number of tokens within the field's range.",
  sessao: "Your session expired. Sign in again.",
  somente_leitura: "Read-only or closed follow-up.",
  sem_empresa: "No active company.",
  sem_permissao: "Only an administrator can change this limit.",
  mfa: "Confirm two-step verification in this session.",
  falha: "I couldn't save that change right now.",
};

/**
 * Show the current size warning threshold and the recommended value. An organization
 * admin sets it; everyone else can only view it. The warning remains informational.
 */
export function LimiteDoAviso({
  limite: limit,
  podeEditar: canEdit,
  onSalvo: onSaved,
}: {
  limite: number;
  podeEditar: boolean;
  onSalvo: (value: number) => void;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const [text, setText] = React.useState(String(limit));
  const [saving, startTransition] = React.useTransition();
  const recommendation = (
    <>
      <p className="text-xs text-muted-foreground">
        {t("Recommended:")} {LIMITE_RECOMENDADO_DO_PESO_DA_MEMORIA.toLocaleString(tagDoIdioma)} {t("tokens")}.{" "}
        {t("The memory goes in full into every reply from every agent; the warning only informs, nothing is cut.")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("Applies to the whole company. Only administrators can change it.")}
      </p>
    </>
  );

  if (!canEdit) {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground" data-testid="memoria-limite">
          {t("Show the weight warning above")} {limit.toLocaleString(tagDoIdioma)} {t("tokens")}
        </p>
        {recommendation}
      </div>
    );
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(text);
    startTransition(async () => {
      const r = await definirLimiteDoPesoDaMemoria(value);
      if (r.ok) {
        onSaved(r.valor);
        toast.success(t("Saved"));
      } else {
        toast.error(t(LIMIT_ERRORS[r.erro]));
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <form onSubmit={save} className="flex flex-wrap items-center gap-2" data-testid="memoria-limite">
        <Label htmlFor="memoria-limite-tokens" className="text-xs font-normal text-muted-foreground">
          {t("Show the weight warning above")}
        </Label>
        <Input
          id="memoria-limite-tokens"
          type="number"
          inputMode="numeric"
          min={LIMITE_MINIMO_DO_PESO_DA_MEMORIA}
          max={LIMITE_MAXIMO_DO_PESO_DA_MEMORIA}
          step={1}
          required
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-28"
        />
        <span className="text-xs text-muted-foreground">{t("tokens")}</span>
        <Button type="submit" size="sm" variant="outline" disabled={saving || Number(text) === limit}>
          {saving ? t("Saving…") : t("Save")}
        </Button>
      </form>
      {recommendation}
    </div>
  );
}

/** Calendar date (`YYYY-MM-DD`) for display. */
/** The row's "Valid until" field saves on blur only if the value changed. */
export function ValidadeDaLinha({
  id,
  valor: value,
  onSalvar: onSave,
}: {
  id: string;
  valor: string;
  onSalvar: (date: string) => void;
}) {
  return (
    <Input
      id={id}
      type="date"
      defaultValue={value}
      onBlur={(e) => {
        if (e.target.value !== value) onSave(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="w-full sm:w-44"
    />
  );
}

export function formatDateOnly(date: string, locale: string): string {
  const [year, month, dayOfMonth] = date.split("-").map(Number);
  if (!year || !month || !dayOfMonth) return date;
  // `new Date(2, …)` interprets year 2 as 1902; setFullYear does not.
  const data = new Date(2000, month - 1, dayOfMonth);
  data.setFullYear(year);
  return data.toLocaleDateString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const NO_READ_FAILURES: FalhasDeLeitura = { documento: false, versoes: false, aprendizados: false };

export function OrgMemoryClient({
  initialState,
  falhasDeLeitura: readFailures = NO_READ_FAILURES,
  hoje: today,
  limiteDoAviso: warningLimit,
  podeEditarOLimite: canEditLimit,
}: Props) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  // Exhaustive by type: a new source in the CHECK without a label here fails compilation
  // rather than displaying an AI-generated entry as "manual".
  const sourceLabel: Record<OrigemDaMemoria, string> = {
    manual: t("manual"),
    flywheel: t("learned automatically"),
    agent: t("noted by the agent"),
  };
  const { data, isError, isFetching, isFetchedAfterMount, refetch } = useOrgMemory(initialState);
  const document = data?.document ?? null;
  const versions = data?.versions ?? [];
  const entries = data?.entries ?? [];
  // A refetch can fail too (the route returns 500 if it cannot read the data).
  // In that case the saved state is unknown, so show the same page warning.
  const allReadsFailed = isError;
  // This prop is a snapshot of read failures from the server render and never updates on its own.
  const refetchSucceeded = isFetchedAfterMount && !isError;
  const serverReadFailures = refetchSucceeded ? NO_READ_FAILURES : readFailures;
  const documentReadFailed = allReadsFailed || serverReadFailures.documento;
  const versionHistoryReadFailed = allReadsFailed || serverReadFailures.versoes;
  const entriesReadFailed = allReadsFailed || serverReadFailures.aprendizados;
  const anyReadFailed = documentReadFailed || versionHistoryReadFailed || entriesReadFailed;
  const canPublish = usePermission("ai.memory.publish");
  const [limit, setLimit] = React.useState(warningLimit);

  const [content, setContent] = React.useState(document?.content ?? "");
  const [historyTarget, setHistoryTarget] = React.useState<OrgMemoryVersionMeta | null>(null);
  const [showArchived, setShowArchived] = React.useState(false);
  /**
   * Which entry is open (`null` means all are closed). Keep this state here rather
   * than in `Accordion` because it belongs to the list.
   */
  const [openEntryId, setOpenEntryId] = React.useState<string | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [validUntil, setValidUntil] = React.useState("");

  const publish = usePublishOrgMemory();
  const createEntry = useCreateOrgMemoryEntry();
  const setStatus = useSetOrgMemoryEntryStatus();
  const setValidity = useSetOrgMemoryEntryValidity();
  const versionDetail = useOrgMemoryVersion(historyTarget?.id ?? null);

  // Sync the textarea when the active version changes externally (for example, another admin publishes).
  const lastSyncedRef = React.useRef(document?.version_id ?? null);
  React.useEffect(() => {
    if (document?.version_id !== lastSyncedRef.current) {
      lastSyncedRef.current = document?.version_id ?? null;
      setContent(document?.content ?? "");
    }
  }, [document?.version_id, document?.content]);

  const isDirty = content !== (document?.content ?? "");
  const canSubmitPublish = canPublish && isDirty && content.trim().length > 0;

  function handlePublish() {
    publish.mutate(content, {
      onSuccess: (res) => {
        toast.success(
          `${t("Version")} v${res.data.version_number} ${t("published — it already applies to all agents.")}`,
        );
      },
      onError: showApiError,
    });
  }

  function handleRestore(versionContent: string, versionNumber: number) {
    setContent(versionContent);
    setHistoryTarget(null);
    toast.info(
      `${t("Content of the")} v${versionNumber} ${t('loaded into the editor. Click "Publish version" to confirm.')}`,
    );
  }

  function handleCreateEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    createEntry.mutate(
      { title: title.trim(), body: body.trim(), valid_until: validUntil || null },
      {
        onSuccess: () => {
          toast.success(t("Learning added."));
          setTitle("");
          setBody("");
          setValidUntil("");
          setFormOpen(false);
        },
        onError: showApiError,
      },
    );
  }

  function handleSetValidity(id: string, date: string) {
    setValidity.mutate(
      { id, valid_until: date || null },
      {
        onSuccess: () => toast.success(t("Expiration updated.")),
        onError: showApiError,
      },
    );
  }

  function handleToggleArchive(id: string, next: "archived" | "active") {
    setStatus.mutate(
      { id, status: next },
      {
        onSuccess: () => {
          toast.success(next === "archived" ? t("Learning archived.") : t("Learning reactivated."));
        },
        onError: showApiError,
      },
    );
  }

  const visibleEntries = entries.filter((e) => (showArchived ? e.status === "archived" : e.status === "active"));

  return (
    <div className="flex flex-col gap-6">
      {/* #4171 — a failed read is not an empty memory. Show the warning at the
          top with the same action as other read failures: retry. */}
      {anyReadFailed && (
        <Card
          className="border-destructive/40 p-4"
          role="alert"
          data-testid="memoria-leitura-falhou"
        >
          <h2 className="font-medium">{t("I couldn't read the memory right now")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "The page couldn't fetch what's saved — that doesn't mean the memory is empty, and the agents keep using what has already been published. Try again in a moment.",
            )}
          </p>
          <Button
            className="mt-3"
            variant="outline"
            size="sm"
            onClick={() => void refetch()}
            disabled={isFetching}
            data-testid="memoria-tentar-de-novo"
          >
            {isFetching ? t("Trying…") : t("Try again")}
          </Button>
        </Card>
      )}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{t("Organization document")}</CardTitle>
              <CardDescription>
                {t(
                  'The base text every AI agent reads before responding — like the "house policy" every new agent would have to memorize.',
                )}
              </CardDescription>
            </div>
            {document ? (
              <Badge variant="success">
                v{document.version_number} {t("active")}
              </Badge>
            ) : documentReadFailed ? (
              // This is "could not read", not "nothing published".
              <Badge variant="neutral" data-testid="memoria-documento-falha">
                {t("I couldn't read the active version")}
              </Badge>
            ) : (
              <Badge variant="neutral">{t("No version published yet")}</Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={t(
              "E.g.: Never promise a discount without confirming with a human. Support hours: 9am–6pm, Mon-Fri. Always call the client by their first name.",
            )}
            className="min-h-[220px] font-mono text-[13px]"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-col gap-2">
              <PesoDaMemoria content={content} entries={entries} hoje={today} limite={limit} />
              <LimiteDoAviso limite={limit} podeEditar={canEditLimit} onSalvo={setLimit} />
            </div>
            <div className="flex items-center gap-2">
              {!canPublish && (
                <span className="text-xs text-muted-foreground">
                  {t("Only admins can publish a new version.")}
                </span>
              )}
              <Button
                onClick={handlePublish}
                disabled={!canSubmitPublish || publish.isPending}
              >
                {publish.isPending ? t("Publishing…") : t("Publish version")}
              </Button>
            </div>
          </div>

          {versions.length > 0 ? (
            <div className="mt-4 border-t border-border pt-3">
              <p className="mb-2 text-xs font-medium text-muted-foreground">{t("Version history")}</p>
              <ul className="flex flex-col gap-1">
                {versions.map((v) => (
                  <li key={v.id}>
                    <button
                      type="button"
                      onClick={() => setHistoryTarget(v)}
                      className="flex w-full items-center gap-3 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent-soft"
                    >
                      <span className="font-mono text-xs">v{v.version_number}</span>
                      <span className="text-xs text-muted-foreground">{formatDate(v.created_at, tagDoIdioma)}</span>
                      {document?.version_id === v.id && (
                        <Badge variant="success" className="text-[10px]">
                          {t("active")}
                        </Badge>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : versionHistoryReadFailed ? (
            <p
              className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground"
              data-testid="memoria-versoes-falha"
            >
              {t("I couldn't read the version history right now.")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{t("Learnings")}</CardTitle>
              <CardDescription>
                {t(
                  "Specific facts and corrections the agents also take into account — added by hand or learned automatically by the system from real conversations.",
                )}
              </CardDescription>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setFormOpen((v) => !v)}>
              <Plus /> {t("New learning")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {formOpen && (
            <form
              onSubmit={handleCreateEntry}
              className="flex flex-col gap-3 rounded-md border border-border bg-surface-elevated p-4"
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="entry-title">{t("Title")}</Label>
                <Input
                  id="entry-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("E.g.: Don't offer free shipping on the first contact")}
                  maxLength={200}
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="entry-body">{t("What the agent should know")}</Label>
                <Textarea
                  id="entry-body"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={t("Describe the rule or learning in plain text.")}
                  className="min-h-[100px]"
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="entry-valid-until">{t("Valid until (optional)")}</Label>
                <Input
                  id="entry-valid-until"
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="w-full sm:w-56"
                />
                <p className="text-xs text-muted-foreground">
                  {t(
                    "Without a date, the learning applies forever. With a date, it drops out of the agents' conversation on its own after that day — that's how the week's schedule or the day's menu stops applying.",
                  )}
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setFormOpen(false)}>
                  {t("Cancel")}
                </Button>
                <Button type="submit" size="sm" disabled={createEntry.isPending}>
                  {createEntry.isPending ? t("Saving…") : t("Save learning")}
                </Button>
              </div>
            </form>
          )}

          {entries.some((e) => e.status === "archived") && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className="self-start text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {showArchived ? t("View active learnings") : t("View archived learnings")}
            </button>
          )}

          {entriesReadFailed && entries.length === 0 ? (
            // This branch used to show "No learned entries yet", incorrectly
            // treating a read failure as evidence that nothing had been taught.
            <p
              className="rounded-md border border-dashed border-destructive/40 p-4 text-sm text-muted-foreground"
              data-testid="memoria-aprendizados-falha"
            >
              {t(
                "I couldn't read the learnings right now. What's already saved still applies to the agents.",
              )}
            </p>
          ) : visibleEntries.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
              {showArchived
                ? t("No archived learnings.")
                : t(
                    'No learnings yet. Use "+ New learning" to teach something the agents should remember in every conversation — or wait for the system to automatically suggest learnings from real support interactions.',
                  )}
            </p>
          ) : (
            <Accordion value={openEntryId} onValueChange={setOpenEntryId}>
              {visibleEntries.map((entry) => (
                <AccordionItem
                  key={entry.id}
                  value={entry.id}
                  summary={
                    <>
                      <span className="font-medium">{entry.title}</span>
                      <Badge variant={entry.source === "manual" ? "neutral" : "info"} className="text-[10px]">
                        {sourceLabel[entry.source]}
                      </Badge>
                      <span className="ml-auto text-xs text-muted-foreground">
                        {formatDate(entry.created_at, tagDoIdioma)}
                      </span>
                    </>
                  }
                >
                  <p className="whitespace-pre-wrap text-text-muted">{entry.body}</p>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor={`entry-validade-${entry.id}`} className="text-xs">
                        {t("Valid until")}
                      </Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <ValidadeDaLinha
                          key={`${entry.id}-${entry.valid_until ?? ""}`}
                          id={`entry-validade-${entry.id}`}
                          valor={entry.valid_until ?? ""}
                          onSalvar={(date) => handleSetValidity(entry.id, date)}
                        />
                        <Badge variant={entry.valid_until ? "info" : "neutral"} className="text-[10px]">
                          {entry.valid_until
                            ? `${t("valid until")} ${formatDateOnly(entry.valid_until, tagDoIdioma)}`
                            : t("no end date")}
                        </Badge>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={setStatus.isPending}
                      onClick={() =>
                        handleToggleArchive(entry.id, entry.status === "active" ? "archived" : "active")
                      }
                      className="w-full sm:w-auto"
                    >
                      {entry.status === "active" ? (
                        <>
                          <Archive /> {t("Archive")}
                        </>
                      ) : (
                        <>
                          <ArrowsClockwise /> {t("Reactivate")}
                        </>
                      )}
                    </Button>
                  </div>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </CardContent>
      </Card>

      <Dialog open={historyTarget != null} onOpenChange={(o) => !o && setHistoryTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {t("Version")} v{historyTarget?.version_number}
            </DialogTitle>
            <DialogDescription>
              {historyTarget ? `${t("Published on")} ${formatDate(historyTarget.created_at, tagDoIdioma)}` : null}
            </DialogDescription>
          </DialogHeader>
          {versionDetail.isLoading ? (
            <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
          ) : (
            <pre className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-surface-elevated p-4 font-mono text-[13px]">
              {versionDetail.data?.content}
            </pre>
          )}
          <DialogFooter>
            <Button
              variant="secondary"
              disabled={!versionDetail.data}
              onClick={() =>
                versionDetail.data &&
                handleRestore(versionDetail.data.content, versionDetail.data.version_number)
              }
            >
              {t("Restore as new version")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
