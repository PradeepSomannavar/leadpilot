"use client";

import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { Brain, Lightbulb, PuzzlePiece } from "@/lib/ui/icons";
import type { TimelineItem } from "@/lib/ai/evolution/aggregate";
import { useT } from "@/hooks/i18n/useT";

const TYPES: Record<TimelineItem["kind"], { rotulo: string; Icone: typeof Brain; cor: string }> = {
  memory: { rotulo: "Rule you taught", Icone: Brain, cor: "text-accent" },
  proposal: { rotulo: "Improvement you approved", Icone: Lightbulb, cor: "text-warning-fg" },
  skill: { rotulo: "Skill installed", Icone: PuzzlePiece, cor: "text-info-fg" },
};

const CUTOFF_OF_AGGREGATOR = 120;

function titleLocal(t: string): string {
  return t.length >= CUTOFF_OF_AGGREGATOR ? `${t.trimEnd()}…` : t;
}

function dayLocal(s: string, language: string): string {
  return new Date(`${s}T00:00:00Z`).toLocaleDateString(language, {
    day: "2-digit",
    month: "2-digit",
    timeZone: "UTC",
  });
}

export function EvolutionTimeline({ items }: { items: TimelineItem[] }) {
  const tagOfLanguage = useLanguageTag();
  const t = useT();
  return (
    <ol className="max-h-80 divide-y divide-border overflow-y-auto">
      {items.map((it, i) => {
        const typeLocal = TYPES[it.kind];
        return (
          <li key={`${it.day}-${it.kind}-${i}`} className="flex items-start gap-3 py-3">
            <typeLocal.Icone size={18} className={`mt-0.5 shrink-0 ${typeLocal.cor}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xs text-text-muted">
                {dayLocal(it.day, tagOfLanguage)} · {t(typeLocal.rotulo)}
              </p>
              <p className="mt-0.5 break-words text-sm">{titleLocal(it.title)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
