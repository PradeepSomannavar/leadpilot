"use client";
import { useMemo, useState } from "react";

import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { atalhosDoFunil } from "@/lib/leads/atalhos-do-card";
import { camposDeDataDoNegocio, camposDoFunil, camposPorEscopo } from "@/lib/leads/campos-do-funil";
import {
  chaveDoDia,
  diasDaSemana,
  gradeDoMes,
  negociosPorDia,
} from "@/lib/kanban/calendario-do-funil";
import type { Pipeline, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";
import { CaretLeft, CaretRight } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

import { LeadDossier } from "./LeadDossier";

const WITHOUT_INTERVAL = "-sem-intervalo";

const BY_DAY_VISIBLE_ITEMS = 3;

interface Props {
  pipelineId: string;
  pipeline: Pipeline;
  stages: Stage[];
  leads: Lead[];
}

export function CalendarioDoFunil({ pipelineId, pipeline: pipelineLocal, stages, leads }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();
  const { data: members } = useAssignableMembers(true);
  const ownerNames = useMemo(
    () => new Map((members ?? []).map((m) => [m.user_id, m.full_name])),
    [members],
  );

  const fields = useMemo(
    () => camposDeDataDoNegocio(pipelineLocal.settings),
    [pipelineLocal.settings],
  );

  const [view, setView] = useState<"mes" | "semana">("mes");
  const [anchor, setAnchor] = useState(() => new Date());
  const [fieldChosen, setFieldChosen] = useState<string | null>(null);
  const [fieldFinalChosen, setFieldFinalChosen] = useState<string | null>(null);
  const [dossierId, setDossierId] = useState<string | null>(null);

  const field =
    fieldChosen && fields.some((c) => c.key === fieldChosen)
      ? fieldChosen
      : (fields[0]?.key ?? null);
  const fieldFinal =
    fieldFinalChosen &&
    fieldFinalChosen !== WITHOUT_INTERVAL &&
    fieldFinalChosen !== field &&
    fields.some((c) => c.key === fieldFinalChosen)
      ? fieldFinalChosen
      : null;

  const byDay = useMemo(
    () => (field ? negociosPorDia(leads, field, fieldFinal) : new Map<string, Lead[]>()),
    [leads, field, fieldFinal],
  );

  const days: (Date | null)[] = useMemo(
    () =>
      view === "mes"
        ? gradeDoMes(anchor.getFullYear(), anchor.getMonth())
        : diasDaSemana(anchor),
    [view, anchor],
  );

  const today = chaveDoDia(new Date());
  const inPeriod = days.some(
    (dayLocal) => dayLocal !== null && (byDay.get(chaveDoDia(dayLocal))?.length ?? 0) > 0,
  );

  const leadOfDossier = dossierId ? (leads.find((l) => l.id === dossierId) ?? null) : null;

  const labelOfPeriod =
    view === "mes"
      ? new Intl.DateTimeFormat(tag, { month: "long", year: "numeric" }).format(
          new Date(anchor.getFullYear(), anchor.getMonth(), 1),
        )
      : `${new Intl.DateTimeFormat(tag, { day: "numeric", month: "short", year: "numeric" }).format(
          days[0]!,
        )} – ${new Intl.DateTimeFormat(tag, { day: "numeric", month: "short" }).format(
          days[days.length - 1]!,
        )}`;

  function move(delta: number) {
    setAnchor((current) =>
      view === "mes"
        ? new Date(current.getFullYear(), current.getMonth() + delta, 1)
        : new Date(current.getFullYear(), current.getMonth(), current.getDate() + 7 * delta),
    );
  }

  if (fields.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
        {t("This pipeline has no date field to build the calendar.")}
      </div>
    );
  }

  const header = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(tag, { weekday: "short" }).format(new Date(2026, 2, 1 + i)),
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="calendario-do-funil">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={view === "mes" ? t("Previous month") : t("Previous week")}
            data-testid="calendario-anterior"
            onClick={() => move(-1)}
          >
            <CaretLeft size={16} aria-hidden />
          </Button>
          <h2 className="min-w-0 truncate text-base font-semibold capitalize">
            {labelOfPeriod}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8"
            aria-label={view === "mes" ? t("Next month") : t("Next week")}
            data-testid="calendario-proximo"
            onClick={() => move(1)}
          >
            <CaretRight size={16} aria-hidden />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={field ?? undefined} onValueChange={setFieldChosen}>
            <SelectTrigger
              aria-label={t("Date field")}
              data-testid="calendario-campo"
              className="h-9 w-auto text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {fields.map((c) => (
                <SelectItem key={c.key} value={c.key}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={fieldFinal ?? WITHOUT_INTERVAL}
            onValueChange={(valueLocal) =>
              setFieldFinalChosen(valueLocal === WITHOUT_INTERVAL ? null : valueLocal)
            }
          >
            <SelectTrigger
              aria-label={t("End date field")}
              data-testid="calendario-campo-final"
              className="h-9 w-auto text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WITHOUT_INTERVAL}>{t("No range")}</SelectItem>
              {fields
                .filter((c) => c.key !== field)
                .map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-0.5 rounded-md border bg-muted p-0.5">
            <button
              type="button"
              data-testid="calendario-mes"
              aria-pressed={view === "mes"}
              onClick={() => setView("mes")}
              className={cn(
                "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                view === "mes"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("Month")}
            </button>
            <button
              type="button"
              data-testid="calendario-semana"
              aria-pressed={view === "semana"}
              onClick={() => setView("semana")}
              className={cn(
                "rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
                view === "semana"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("Week")}
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <div className="grid grid-cols-7 border-b bg-muted/40">
          {header.map((labelLocal, i) => (
            <div
              key={`${labelLocal}-${i}`}
              className="py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
            >
              {labelLocal}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 divide-x divide-y">
          {days.map((dayLocal2, i) => {
            if (!dayLocal2) {
              return (
                <div key={`vazio-${i}`} className="min-h-[104px] bg-muted/15" aria-hidden />
              );
            }

            const keyLocal = chaveDoDia(dayLocal2);
            const ofDay = byDay.get(keyLocal) ?? [];
            const excess = ofDay.length - BY_DAY_VISIBLE_ITEMS;

            return (
              <div
                key={keyLocal}
                data-testid={`calendario-dia-${keyLocal}`}
                className={cn(
                  "flex min-h-[104px] flex-col gap-1 p-1.5",
                  keyLocal === today && "bg-primary/5",
                )}
              >
                <span
                  className={cn(
                    "flex h-6 w-6 items-center justify-center self-start rounded-full text-xs font-semibold",
                    keyLocal === today
                      ? "bg-primary font-bold text-primary-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {dayLocal2.getDate()}
                </span>

                {ofDay.slice(0, BY_DAY_VISIBLE_ITEMS).map((lead) => (
                  <button
                    key={lead.id}
                    type="button"
                    data-testid={`calendario-negocio-${lead.id}`}
                    title={lead.title}
                    onClick={() => setDossierId(lead.id)}
                    className="w-full truncate rounded-md bg-primary/10 px-1.5 py-0.5 text-left text-[10px] font-medium text-primary transition-colors hover:bg-primary/20"
                  >
                    {lead.title}
                  </button>
                ))}

                {excess > 0 ? (
                  <span className="pl-1 text-[10px] font-semibold text-muted-foreground">
                    +{excess} {t("more")}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {leads.length > 0 && !inPeriod && (
        <p className="text-sm text-muted-foreground">
          {byDay.size === 0
            ? t("No deals with this date field.")
            : t("No deals with this date field in this period.")}
        </p>
      )}

      {leadOfDossier && (
        <LeadDossier
          open
          onOpenChange={(openLocal) => {
            if (!openLocal) setDossierId(null);
          }}
          lead={leadOfDossier}
          pipelineId={pipelineId}
          fieldDefs={camposPorEscopo(camposDoFunil(pipelineLocal.settings), "negocio")}
          stageName={stages.find((s) => s.id === leadOfDossier.stage_id)?.name ?? "—"}
          ownerNames={ownerNames}
          atalhos={atalhosDoFunil(pipelineLocal.settings)}
        />
      )}
    </div>
  );
}
