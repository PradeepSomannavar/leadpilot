"use client";
import { useState, type MouseEvent } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { bandLabel, type ScoreBand } from "@/lib/kanban/score-band";

interface Factor {
  pontos: number;
  frase: string;
  ancora?: { kind: string; id: string };
}

interface ScoreSlotProps {
  probability: number;
  band: ScoreBand;
  reason: string;
  factors: Factor[];
}

export function ScoreSlot({ probability, band, reason, factors }: ScoreSlotProps) {
  const t = useT();
  const [openLocal, setOpen] = useState(false);

  const stop = (e: MouseEvent) => {
    e.stopPropagation();
  };

  return (
    <Popover open={openLocal} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => {
            stop(e);
            setOpen((v) => !v);
          }}
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          aria-label={`${t("Probability")} ${probability}%, ${bandLabel(band, t)}. ${t("See why.")}`}
          className="flex min-w-0 items-center gap-2 rounded-md text-left"
        >
          <span
            className="h-[3px] w-16 shrink-0 overflow-hidden rounded-full bg-border"
            aria-hidden
          >
            <span
              className={cn(
                "block h-full rounded-full",
                band === "quente" && "bg-accent",
                band === "morno" && "bg-warning",
                band === "frio" && "bg-text-muted",
              )}
              style={{ width: `${probability}%` }}
            />
          </span>
          <span className="tabular-nums text-text-muted">{probability}%</span>
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        className="w-72 text-xs"
        onClick={stop}
        data-testid="score-evidencias"
      >
        <p className="font-medium text-text">{bandLabel(band, t)} · {probability}%</p>
        {reason !== "" && <p className="mt-1 text-text-muted">{reason}</p>}

        {factors.length > 0 ? (
          <ul className="mt-2 space-y-1">
            {factors.map((f, i) => (
              <li key={`${f.frase}-${i}`} className="flex items-baseline gap-2">
                <span
                  className={cn(
                    "shrink-0 tabular-nums",
                    f.pontos > 0 ? "text-accent" : "text-warning-fg",
                  )}
                >
                  {f.pontos > 0 ? "+" : "−"}
                  {Math.abs(f.pontos)}
                </span>
                <span className="min-w-0 flex-1 text-text">
                  {f.frase}
                  {f.ancora && (
                    <span className="ml-1 text-text-muted">
                      ({f.ancora.kind === "message" ? t("view the message") : t("supporting record")})
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-text-muted">{t("No evidence recorded.")}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}
