"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";
import {
  activityLabel,
  actorLabel,
  actorName,
  actorShape,
} from "@/lib/leads/activity-vocabulary";
import { agrupaTimeline, ehBlocoColapsavel, ehBlocoDeDia } from "@/lib/leads/timeline-grouping";
import type { TimelineItemView } from "@/lib/types/contacts";

interface Props {
  itens: TimelineItemView[];
  chegouAoVivo: Set<string>;
  isLoading: boolean;
  isError: boolean;
}

function when(iso: string, language: string): string {
  try {
    return new Intl.DateTimeFormat(language, {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function Marker({ item }: { item: TimelineItemView }) {
  const shape = actorShape(item.actor_kind ?? null);
  return (
    <span
      aria-hidden
      className={cn(
        "mt-1 h-2 w-2 shrink-0 rounded-full",
        shape === "filled" && "bg-text",
        shape === "ring" && "border border-text bg-transparent",
        shape === "dashed" && "border border-dashed border-text-muted bg-transparent",
      )}
    />
  );
}

function Row({ item, aoVivo: onLive }: { item: TimelineItemView; aoVivo?: boolean }) {
  const tagOfLanguage = useTagDeIdioma();
  const t = useT();
  const name = actorName(
    item.actor_kind ?? null,
    {
      agente: item.actor_agent_name ?? null,
      usuario: item.actor_user_name ?? null,
    },
    t,
  );
  return (
    <li className="flex gap-2 py-1.5">
      <Marker item={item} />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-text">
          {t(activityLabel(item.type))}
          {onLive && (
            <span className="ml-1.5 text-[10px] uppercase tracking-wide text-accent">
              {t("now")}
            </span>
          )}
        </p>
        {item.reason && <p className="mt-0.5 text-xs text-text-muted">{t(item.reason)}</p>}
        <p className="mt-0.5 text-[11px] text-text-muted">
          {name} · {when(item.performed_at, tagOfLanguage)}
        </p>
      </div>
    </li>
  );
}

export function LeadTimeline({ itens: items, chegouAoVivo: arrivedOnLive, isLoading, isError }: Props) {
  const t = useT();
  const [openItems, setOpenItems] = useState<Set<number>>(new Set());
  const blocks = agrupaTimeline(items, arrivedOnLive);

  if (isLoading) {
    return <p className="py-4 text-xs text-text-muted">{t("Loading the timeline…")}</p>;
  }
  if (isError) {
    return (
      <p className="py-4 text-xs text-warning-fg">
        {t("I couldn't load the timeline. Try again in a moment.")}
      </p>
    );
  }
  if (items.length === 0) {
    return (
      <p className="py-4 text-xs text-text-muted">
        {t("Nothing has happened with this deal yet.")}
      </p>
    );
  }

  return (
    <ul className="border-l border-border pl-3">
      {blocks.map((b, i) => {
        if (b.tipo === "item") {
          return <Row key={b.item.id} item={b.item} aoVivo={b.aoVivo} />;
        }
        if (b.tipo === "dia") {
          if (!ehBlocoDeDia(b)) return <Row key={b.itens[0]!.id} item={b.itens[0]!} />;
          const open = openItems.has(i);
          return (
            <li key={b.dia} className="py-1.5">
              <button
                type="button"
                onClick={() =>
                  setOpenItems((prev) => {
                    const next = new Set(prev);
                    if (next.has(i)) next.delete(i);
                    else next.add(i);
                    return next;
                  })
                }
                aria-expanded={open}
                className="flex w-full items-center gap-2 text-left text-xs text-text-muted hover:text-text"
              >
                <span aria-hidden className="mt-1 h-2 w-0.5 shrink-0 bg-border" />
                <span className="first-letter:uppercase">{b.rotulo}</span>
                <span className="text-text-muted">· {b.itens.length} {t("actions")}</span>
                <span aria-hidden className="ml-auto text-[10px]">
                  {open ? "−" : "+"}
                </span>
              </button>
              {open && (
                <ul className="ml-2 border-l border-border pl-3">
                  {b.itens.map((it) => (
                    <Row key={it.id} item={it} />
                  ))}
                </ul>
              )}
            </li>
          );
        }
        if (!ehBlocoColapsavel(b)) {
          return <Row key={b.itens[0]!.id} item={b.itens[0]!} />;
        }
        const openLocal = openItems.has(i);
        const first = b.itens[0]!;
        const nameLocal = actorName(
          first.actor_kind ?? null,
          {
            agente: first.actor_agent_name ?? null,
            usuario: first.actor_user_name ?? null,
          },
          t,
        );
        return (
          <li key={`g${i}`} className="py-1.5">
            <button
              type="button"
              onClick={() =>
                setOpenItems((prev) => {
                  const next = new Set(prev);
                  if (next.has(i)) next.delete(i);
                  else next.add(i);
                  return next;
                })
              }
              aria-expanded={openLocal}
              className="flex w-full items-center gap-2 text-left text-xs text-text-muted hover:text-text"
            >
              <Marker item={first} />
              <span>
                {nameLocal} · {b.itens.length} {t("actions")}
              </span>
              <span aria-hidden className="ml-auto text-[10px]">
                {openLocal ? "−" : "+"}
              </span>
            </button>
            {openLocal && (
              <ul className="ml-2 border-l border-border pl-3">
                {b.itens.map((it) => (
                  <Row key={it.id} item={it} />
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
