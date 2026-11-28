"use client";

import { useLocaleDeData, useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import { useMemo, useState } from "react";
import Link from "next/link";
import { format, formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { CaretLeft, Clock, Pause, Play, SkipForward, Trash, Warning } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import {
  descreveEvento,
  rotuloDoStatus,
  tipoDoNo,
  tomDoStatus,
  type EventoDeEnrollment,
  type NoDoDossie,
} from "@/lib/followup/eventos-legiveis";
import { DESFECHOS, statusCancelavel } from "@/lib/followup/vocabulario";
import { useFollowupEnrollment, useIntervirNoFollowup } from "@/hooks/followup/useFollowupEnrollment";
import { useCancelFollowupEnrollment } from "@/hooks/followup/useFollowupQueue";
import { useT } from "@/hooks/i18n/useT";

import { PlanoDeTempoBloco } from "./PlanoDeTempo";

interface Props {
  id: string;
  canWrite: boolean;
}

const PAUSAVEL = new Set(["active", "waiting_reply"]);
// A person can also cancel a paused enrollment — no need to resume first just to
// close it.

function absolute(iso: string | null, locale: Locale): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : format(d, "dd/MM/yyyy HH:mm", { locale: locale });
}

function relative(iso: string | null, locale: Locale): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return formatDistanceToNowStrict(d, { addSuffix: true, locale: locale });
}

/** The value understood by `<input type="datetime-local>`, in the viewer's time zone. */
function toLocalField(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Field({ rotulo: label, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] uppercase tracking-wide text-text-muted">{label}</span>
      <span className="text-sm text-text">{children}</span>
    </div>
  );
}

/** The FLOW timeline — related to, but distinct from, the deal timeline. */
function Timeline({
  eventos: events,
  nos: nodes,
  autores: authors,
  truncado,
}: {
  eventos: EventoDeEnrollment[];
  nos: NoDoDossie[];
  autores: Record<string, string>;
  truncado: boolean;
}) {
  const t = useT();
  // At the component TOP, never inside `map`: a hook in a loop violates React's
  // Rules of Hooks, and the codemod that inserted them does not know this boundary.
  const tagDoIdioma = useTagDeIdioma();
  const localeDaData = useLocaleDeData();
  const byId = useMemo(() => Object.fromEntries(nodes.map((n) => [n.id, n])), [nodes]);

  if (events.length === 0) {
    return (
      <p className="py-4 text-sm text-text-muted" data-testid="dossie-timeline-vazia">
        {t("This follow-up hasn't taken any steps yet.")}
      </p>
    );
  }

  return (
    <>
      {truncado && (
        <p className="pb-2 text-xs text-warning-fg">
          {t("Showing the first steps — this follow-up has more history than fits on this screen.")}
        </p>
      )}
      <ul className="border-l border-border pl-3" data-testid="dossie-timeline">
        {events.map((event) => {
          const read = descreveEvento(event, byId, tagDoIdioma);
          const authorId = (event.payload as { actor_user_id?: unknown } | null)?.actor_user_id;
          const name = typeof authorId === "string" ? authors[authorId] : undefined;
          return (
            <li key={event.id} className="flex gap-2 py-2" data-testid="dossie-evento">
              <span
                aria-hidden
                className={cn(
                  "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                  read.autor === "pessoa" && "bg-text",
                  read.autor === "motor" && "border border-text bg-transparent",
                  read.autor === "cliente" && "border border-dashed border-text-muted bg-transparent",
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-text">{t(read.titulo)}</p>
                {read.detalhe && <p className="mt-0.5 text-xs text-text-muted">{t(read.detalhe)}</p>}
                <p className="mt-0.5 text-[11px] text-text-muted">
                  {read.onde}
                  {name ? ` · ${name}` : ""} · {absolute(event.created_at, localeDaData)}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function DossieDoFollowup({ id, canWrite }: Props) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const { data, isLoading, isError } = useFollowupEnrollment(id);
  const intervir = useIntervirNoFollowup();
  const cancel = useCancelFollowupEnrollment();
  const [adiando, setAdiando] = useState(false);
  const [when, setWhen] = useState("");
  const [pulando, setPulando] = useState(false);
  const [canceling, setCanceling] = useState(false);


  if (isLoading) {
    return <p className="p-6 text-sm text-text-muted">{t("Loading the follow-up…")}</p>;
  }
  // An error does NOT mean "does not exist": a follow-up that failed to load and
  // one that disappeared call for opposite actions from the viewer.
  if (isError || !data) {
    return (
      <div className="p-6">
        <p className="text-sm text-warning-fg">
          {t("Couldn't load this follow-up. Reload the page; if it persists, it may have been removed.")}
        </p>
        <Link href="/app/ai/followups" className="mt-3 inline-block text-sm underline">
          {t("Back to the queue")}
        </Link>
      </div>
    );
  }

  // The SERVER decides whether the engine is busy (the database clock is
  // authoritative); the UI only displays the response.
  const engineBusy = data.motor_ocupado;
  const canPause = canWrite && PAUSAVEL.has(data.status);
  const canResume = canWrite && data.status === "paused_manual";
  const canChangeClock = canWrite && PAUSAVEL.has(data.status);
  const canCancel = canWrite && statusCancelavel(data.status);

  const skip = (edgeId?: string) => {
    intervir.mutate({ id, acao: "skip", body: edgeId ? { edge_id: edgeId } : {} });
    setPulando(false);
  };

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header className="flex flex-col gap-3">
        <Link
          href="/app/ai/followups"
          className="inline-flex w-fit items-center gap-1 text-sm text-text-muted hover:text-text"
        >
          <CaretLeft size={14} aria-hidden /> {t("Follow-up queue")}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{data.contact.name}</h1>
          <Badge variant={tomDoStatus(data.status)} data-testid="dossie-status">
            {rotuloDoStatus(data.status, t)}
          </Badge>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Field rotulo={t("Flow")}>{data.flow.name ?? t("Flow removed")}</Field>
          <Field rotulo={t("Agent")}>{data.agent_name ?? t("No agent pinned")}</Field>
          <Field rotulo={t("Started")}>{absolute(data.started_at, localeDaData)}</Field>
          <Field rotulo={t("Steps run")}>{data.steps_taken}</Field>
        </div>
      </header>

      <section className="rounded-md border border-border p-4" data-testid="dossie-onde-esta">
        <h2 className="mb-2 text-sm font-medium">{t("Where it is now")}</h2>
        <div className="flex flex-col gap-1">
          <p className="text-sm text-text">
            {data.no_atual ? (
              <>
                <span className="font-medium">{data.no_atual.rotulo}</span>{" "}
                <span className="text-text-muted">
                  ({t(tipoDoNo(data.no_atual.tipo))} — {t(data.no_atual.resumo)})
                </span>
              </>
            ) : (
  // The step is no longer in the pinned graph: showing its ID EXPLICITLY
  // enables investigation; hiding it would leave the UI silent.
              <span className="text-text-muted">
                {t("step")} {data.current_node_id} — {t("no longer exists in the published version of this flow")}
              </span>
            )}
          </p>
          <p className="flex items-center gap-1.5 text-sm text-text-muted" data-testid="dossie-proximo-passo">
            <Clock size={14} aria-hidden />
            {data.next_eval_at
              ? `${t("Resumes")} ${relative(data.next_eval_at, localeDaData)} (${absolute(data.next_eval_at, localeDaData)})`
              : data.status === "paused_manual"
                ? t("Stopped until someone resumes it")
                : data.completed_at
                  ? `${t("Ended on")} ${absolute(data.completed_at, localeDaData)}`
                  : t("No next step scheduled")}
          </p>
          {data.outcome && (
            <p className="text-sm text-text-muted">
              {t("Outcome")}: {t(DESFECHOS[data.outcome as keyof typeof DESFECHOS])}
            </p>
          )}
          {data.cancel_reason && (
            <p className="text-sm text-text-muted">
              {/* `t()` returns the original text when no translation exists: a reason stored
                  as a raw code still appears as before, while one with a dictionary
                  entry (e.g. MOTIVO_DA_VAGA_OCUPADA_DEMAIS) uses the UI language. */}
              {t("Reason")}: {t(data.cancel_reason)}
            </p>
          )}
          {data.last_error && (
            <p className="flex items-center gap-1.5 text-sm text-warning-fg">
              <Warning size={14} aria-hidden /> {t("Failed to process the step")}: {data.last_error} ({t("automatic retry")}{" "}
              {data.attempts} {t("of")} {data.max_attempts})
            </p>
          )}
          {engineBusy && (
            <p className="text-xs text-text-muted" data-testid="dossie-motor-ocupado">
              {t(
                "The automation is running this follow-up right now — the actions below may be refused for a few moments.",
              )}
            </p>
          )}
        </div>
      </section>

      {canWrite && (
        <section className="flex flex-wrap gap-2" data-testid="dossie-acoes">
          {canPause && (
            <Button
              variant="outline"
              size="sm"
              data-testid="dossie-pausar"
              disabled={intervir.isPending}
              onClick={() => intervir.mutate({ id, acao: "pause" })}
            >
              <Pause size={14} aria-hidden className="mr-1" /> {t("Pause")}
            </Button>
          )}
          {canResume && (
            <Button
              variant="outline"
              size="sm"
              data-testid="dossie-retomar"
              disabled={intervir.isPending}
              onClick={() => intervir.mutate({ id, acao: "resume" })}
            >
              <Play size={14} aria-hidden className="mr-1" /> {t("Resume")}
            </Button>
          )}
          {canChangeClock && (
            <Button
              variant="outline"
              size="sm"
              data-testid="dossie-adiar"
              disabled={intervir.isPending}
              onClick={() => {
                const base = data.next_eval_at ? new Date(data.next_eval_at) : new Date();
                const target = base.getTime() > Date.now() ? base : new Date();
                target.setDate(target.getDate() + 1);
                setWhen(toLocalField(target));
                setAdiando(true);
              }}
            >
              <Clock size={14} aria-hidden className="mr-1" /> {t("Postpone")}
            </Button>
          )}
          {/*
            NO OUTPUT MEANS NO BUTTON — not a disabled button.
            A step without an outgoing edge can NEVER be skipped to somewhere else; this is not
            a temporary restriction.

            The rule as formulated by `@QAVivo`, identifying who pays and how:
            disabled PROMISES not now, so it suits temporary
            states (`isPending`, resolved in seconds). A PERMANENTLY
            disabled button makes users look for an enabling condition — one that
            does not exist, making them blame themselves.

            The same family as this wave's adaptive mode: the UI offering what
            the code ignores. There it misrepresented the RESULT; here it
            would misrepresent the POSSIBILITY.
          */}
          {canChangeClock && data.saidas.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              data-testid="dossie-pular"
              disabled={intervir.isPending}
              onClick={() => (data.saidas.length === 1 ? skip() : setPulando(true))}
            >
              <SkipForward size={14} aria-hidden className="mr-1" /> {t("Skip this step")}
            </Button>
          )}
          {/*
            Cancel ALSO belongs here, not only in the queue: users opening the dossier
            to decide what to do with this follow-up should not have to go back
            to choose its only definitive exit. It uses the same route as the queue.
          */}
          {canCancel && (
            <Button
              variant="ghost"
              size="sm"
              data-testid="dossie-cancelar"
              disabled={cancel.isPending}
              onClick={() => setCanceling(true)}
            >
              <Trash size={14} aria-hidden className="mr-1 text-error" /> {t("Cancel follow-up")}
            </Button>
          )}
        </section>
      )}

      <PlanoDeTempoBloco
        plano={data.plano_de_tempo}
        nos={data.nos}
        decididoRelativo={relative(data.plano_de_tempo?.decidido_em ?? null, localeDaData)}
      />

      <section className="rounded-md border border-border p-4">
        <h2 className="mb-1 text-sm font-medium">{t("What already happened")}</h2>
        <Timeline
          eventos={data.eventos}
          nos={data.nos}
          autores={data.autores}
          truncado={data.eventos_truncados}
        />
      </section>

      <Dialog open={adiando} onOpenChange={setAdiando}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Postpone the next step")}</DialogTitle>
            <DialogDescription>
              {t("The follow-up stays on the same step and resumes at the time you choose.")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="adiar-quando">{t("New time")}</Label>
            <Input
              id="adiar-quando"
              type="datetime-local"
              value={when}
              onChange={(e) => setWhen(e.target.value)}
              data-testid="dossie-adiar-quando"
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAdiando(false)}>
              {t("Back")}
            </Button>
            <Button
              data-testid="dossie-adiar-confirmar"
              disabled={!when || intervir.isPending}
              onClick={() => {
                const d = new Date(when);
                if (Number.isNaN(d.getTime())) return;
                intervir.mutate({ id, acao: "snooze", body: { next_eval_at: d.toISOString() } });
                setAdiando(false);
              }}
            >
              {t("Postpone")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={canceling} onOpenChange={setCanceling}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Cancel this follow-up?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("The lead won't receive any more messages from this flow. Unlike pausing, this can't be undone.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Back")}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              data-testid="dossie-cancelar-confirmar"
              onClick={() => {
                cancel.mutate(id);
                setCanceling(false);
              }}
            >
              {t("Cancel follow-up")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={pulando} onOpenChange={setPulando}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("Which way to go?")}</DialogTitle>
            <DialogDescription>
              {t(
                "This step has more than one path in the flow. Choosing for you would mean deciding the direction of the conversation without asking.",
              )}
            </DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col gap-2">
            {data.saidas.map((s) => (
              <li key={s.edge_id}>
                <Button
                  variant="outline"
                  className="w-full justify-start"
                  data-testid="dossie-pular-opcao"
                  disabled={intervir.isPending}
                  onClick={() => skip(s.edge_id)}
                >
                  <span className="truncate">
                    {s.target_rotulo} <span className="text-text-muted">— {s.quando}</span>
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
