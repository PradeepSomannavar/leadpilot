"use client";

import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/empty";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { useActivityReport } from "@/hooks/reports/useActivityReport";
import type {
  LinhaDeAtividade,
  LinhaDeAtor,
  LinhaDeTipo,
  LinhaDoDia,
} from "@/lib/reports/atividades";
import { ClockCounterClockwise } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

const PERIODS = [7, 30, 90] as const;

/**
 * Actor marker: SHAPE, never color. Use the same three shapes as the kanban and
 * timeline.
 */
function ActorMarker({ forma: shape }: { forma: LinhaDeAtor["forma"] }) {
  return (
    <span
      aria-hidden
      className={cn(
        "h-2 w-2 shrink-0",
        shape === "filled" && "rounded-full bg-accent",
        shape === "ring" && "rounded-full border border-accent bg-surface",
        shape === "dashed" && "rounded-full border border-dashed border-border-strong",
      )}
    />
  );
}

function RowBar({ fatia: timeSlice }: { fatia: number }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-accent" style={{ width: `${timeSlice}%` }} />
    </div>
  );
}

function readableDateTime(iso: string, language: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(language, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function DailySeries({ dias: days }: { dias: LinhaDoDia[] }) {
  const cap = Math.max(1, ...days.map((d) => d.quantidade));
  return (
    <div className="flex items-end gap-1 overflow-x-auto pb-1" data-testid="serie-diaria">
      {days.map((d) => (
        <div key={d.data} className="flex min-w-[18px] flex-1 flex-col items-center gap-1">
          <div
            className="w-full rounded-sm bg-accent/70"
            style={{ height: `${Math.max(2, (d.quantidade / cap) * 72)}px` }}
            title={`${d.rotulo}: ${d.quantidade}`}
            data-dia={d.data}
            data-quantidade={d.quantidade}
          />
          <span className="text-[10px] tabular-nums text-muted-foreground">{d.rotulo}</span>
          {/* Show the day's number explicitly. With a mouse, it is in the bar's `title`
              (shown on hover); on touch screens there is no hover, and the bar's
              height alone does not give the count. */}
          <span className="text-[10px] tabular-nums [@media(hover:hover)]:sr-only">
            {d.quantidade}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ActivityReportClient() {
  const t = useT();
  const [days, setDays] = useState<number>(7);
  const { data, isLoading, isError } = useActivityReport(days);

  const report = data?.data;

  const selector = (
    <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
      <SelectTrigger className="w-44" aria-label={t("Period")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PERIODS.map((p) => (
          <SelectItem key={p} value={String(p)}>
            {t("Latest")} {p} {t("days")}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (isLoading) {
    return (
      <div className="flex flex-col gap-6">
        {selector}
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      </div>
    );
  }

  if (isError || !report) {
    return (
      <div className="flex flex-col gap-6">
        {selector}
        <p className="text-sm text-destructive">{t("Error loading the report.")}</p>
      </div>
    );
  }

  const { total, resumo: summary, atores: actors, tipos: types, atividades: activities, truncado: truncated, vocabulario: vocabulary } = report;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        {selector}
        <p className="text-sm text-muted-foreground" data-testid="total-de-atividades">
          {total} {total === 1 ? t("event") : t("events")}
        </p>
      </div>

      {total === 0 ? (
        // Zero is an ANSWER, not an error: "nothing happened in this period" is
        // exactly what the manager needs to know, and a chart of zeroes would say …
        <EmptyState
          icon={ClockCounterClockwise}
          headline={t("Nothing happened in this period")}
          subcopy={t(
            "No event was recorded in the selected window — not by people, and not by agents. Extend the period or check that support is up and running.",
          )}
          primary={{ label: t("View conversations"), href: "/app/inbox" }}
        />
      ) : (
        <>
          {/* THE QUESTION, answered in three numbers: how much humans did, how much
              agents did, and how much neither did. */}
          <div className="grid gap-3 sm:grid-cols-3">
            <SourceCard
              rotulo={t("The team")}
              valor={summary.pessoas}
              total={total}
              forma="filled"
            />
            <SourceCard
              rotulo={t("The agents")}
              valor={summary.agentes}
              total={total}
              forma="ring"
            />
            <SourceCard
              rotulo={t("Automatic")}
              valor={summary.automatico}
              total={total}
              forma="dashed"
            />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("When")}</CardTitle>
            </CardHeader>
            <CardContent>
              <DailySeries dias={report.dias} />
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t("Who did it")}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3" data-testid="ranking-de-atores">
                {actors.map((a) => (
                  <RowWithBar
                    key={a.chave}
                    forma={a.forma}
                    nome={a.nome}
                    quantidade={a.quantidade}
                    fatia={a.fatia}
                  />
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">{t("What was done")}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3" data-testid="ranking-de-tipos">
                {types.map((tp: LinhaDeTipo) => (
                  <RowWithBar
                    key={tp.type}
                    nome={tp.rotulo}
                    quantidade={tp.quantidade}
                    fatia={tp.fatia}
                  />
                ))}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t("Operation timeline")}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="flex flex-col gap-2" data-testid="lista-de-atividades">
                {activities.map((i: LinhaDeAtividade) => (
                  <li
                    key={i.id}
                    className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md border border-border p-2 text-sm"
                  >
                    <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                      {readableDateTime(i.quando, "pt-BR")}
                    </span>
                    <ActorMarker forma={i.atorForma} />
                    <span className="font-medium">{i.rotulo}</span>
                    <span className="text-xs text-muted-foreground">{i.atorNome}</span>
                    {/* What to do with this row: follow it to the deal. A
                        report that only lists things is decoration. */}
                    {i.negocioId && (
                      <Link
                        href={`/app/leads/${i.negocioId}`}
                        className="text-xs text-accent underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                      >
                        {i.negocioTitulo ?? `${t(vocabulary.deal)} ${i.negocioId.slice(0, 8)}`}
                      </Link>
                    )}
                    {i.contatoNome && (
                      <span className="text-xs text-muted-foreground">· {i.contatoNome}</span>
                    )}
                    {i.motivo && (
                      <span className="w-full text-xs text-muted-foreground max-md:wrap-anywhere md:truncate">
                        {i.motivo}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {truncated && (
                // State where the results were cut off. Without this line, a busy period
                // would look quiet: the list would end and no one would know that …
                <p className="mt-3 text-xs text-muted-foreground" data-testid="aviso-de-corte">
                  {t("The list shows only the most recent ones.")} {t("In the period there was")} {total}{" "}
                  {t("events.")}
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function SourceCard({
  rotulo: displayLabel,
  valor: inputValue,
  total,
  forma: shape,
}: {
  rotulo: string;
  valor: number;
  total: number;
  forma: LinhaDeAtor["forma"];
}) {
  const timeSlice = total > 0 ? Math.round((inputValue / total) * 100) : 0;
  return (
    <Card data-testid={`origem-${shape}`}>
      <CardContent className="flex flex-col gap-1 p-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <ActorMarker forma={shape} />
          {displayLabel}
        </div>
        <div className="text-2xl font-semibold tabular-nums">{inputValue}</div>
        <div className="text-xs text-muted-foreground tabular-nums">{timeSlice}%</div>
      </CardContent>
    </Card>
  );
}

function RowWithBar({
  forma: shape,
  nome: displayName,
  quantidade: quantity,
  fatia: timeSlice,
}: {
  forma?: LinhaDeAtor["forma"];
  nome: string;
  quantidade: number;
  fatia: number;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-center gap-2">
          {shape && <ActorMarker forma={shape} />}
          <span className="truncate">{displayName}</span>
        </span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{quantity}</span>
      </div>
      <RowBar fatia={timeSlice} />
    </div>
  );
}
