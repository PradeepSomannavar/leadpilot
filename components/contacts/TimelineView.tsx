"use client";

import type { Locale } from "date-fns";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useMemo } from "react";
import { format, isToday, isYesterday } from "date-fns";
import { useT } from "@/hooks/i18n/useT";
import { ChatCircle, Users, Storefront, Robot, Gear } from "@/lib/ui/icons";
import type { Icon as PhosphorIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useTimeline } from "@/hooks/contacts/useTimeline";
import type { TimelineItemView as TimelineItem } from "@/lib/types/contacts";
import { activityLabel, actorName, actorShape } from "@/lib/leads/activity-vocabulary";

interface Props {
  contactId: string;
  types?: string[];
}

const ICON_MAP: Record<string, PhosphorIcon> = {
  whatsapp: ChatCircle,
  crm: Users,
  nuvemshop: Storefront,
  ai: Robot,
  system: Gear,
};

function dayHeader(d: Date, t: (text: string) => string = (textLocal) => textLocal, locale: Locale): string {
  if (isToday(d)) return t("Today");
  if (isYesterday(d)) return t("Yesterday");
  return format(d, "dd/MM/yyyy", { locale: locale });
}

function dayLocalOfKey(keyLocal: string): Date {
  const [year = 0, month = 1, day = 1] = keyLocal.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function summarizePayload(p: Record<string, unknown>): string {
  if (!p) return "";
  for (const field of ["body", "text", "summary", "reason", "note"]) {
    const v = p[field];
    if (typeof v === "string" && v.trim() !== "") return v.slice(0, 200);
  }
  return "";
}

export function TimelineView({ contactId, types }: Props) {
  const localeOfData = useLocaleDeData();
  const t = useT();
  const q = useTimeline(contactId, types);

  const grouped = useMemo(() => {
    const items: TimelineItem[] = q.data?.pages.flatMap((p) => p.data) ?? [];
    const map = new Map<string, TimelineItem[]>();
    for (const it of items) {
      const d = new Date(it.performed_at);
      const key = format(d, "yyyy-MM-dd");
      const arr = map.get(key) ?? [];
      arr.push(it);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [q.data]);

  if (q.isLoading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }

  if (q.isError) {
    return (
      <Card className="p-4">
        <p className="text-sm text-error-fg">{t("Error loading timeline.")}</p>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => q.refetch()}>
          {t("Try again")}
        </Button>
      </Card>
    );
  }

  if (grouped.length === 0) {
    return (
      <Card className="p-6 text-center text-sm text-muted-foreground">
        {t("No activity recorded yet.")}
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {grouped.map(([key, items]) => {
        const date = dayLocalOfKey(key);
        return (
          <section key={key} className="space-y-2">
            <h3 className="sticky top-0 z-10 bg-background py-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {dayHeader(date, t, localeOfData)}
            </h3>
            <ul className="space-y-2">
              {items.map((it) => {
                const Icon = ICON_MAP[it.source_module] ?? Gear;
                const label = t(activityLabel(it.type));
                const reasonTrim = (it.reason ?? "").trim();
                const body = reasonTrim ? t(reasonTrim) : summarizePayload(it.payload);
                const shape = actorShape(it.actor_kind ?? null);
                const who = actorName(
                  it.actor_kind ?? null,
                  {
                    agente: it.actor_agent_name,
                    usuario: it.actor_user_name,
                  },
                  t,
                );
                const time = format(new Date(it.performed_at), "HH:mm", { locale: localeOfData });
                return (
                  <li
                    key={it.id}
                    className="flex items-start gap-3 rounded-md border border-border bg-card p-3"
                  >
                    <div
                      className={cn(
                        "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center text-accent",
                        shape === "filled" && "rounded-full bg-accent-soft",
                        shape === "ring" && "rounded-full border border-accent bg-surface ring-1 ring-inset ring-accent/40",
                        shape === "dashed" && "rounded-full border border-dashed border-border-strong",
                      )}
                      aria-hidden
                    >
                      <Icon size={16} weight="duotone" aria-hidden />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">
                          {label}
                          {who && (
                            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                              · {who}
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground">{time}</span>
                      </div>
                      {body && (
                        <p className="mt-1 truncate text-sm text-muted-foreground" title={body}>
                          {body}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {q.hasNextPage && (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => q.fetchNextPage()}
            disabled={q.isFetchingNextPage}
          >
            {q.isFetchingNextPage ? t("Loading…") : t("Load more")}
          </Button>
        </div>
      )}
    </div>
  );
}
