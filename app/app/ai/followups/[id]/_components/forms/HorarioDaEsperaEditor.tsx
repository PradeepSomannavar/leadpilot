"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { HorarioDaEspera } from "@/lib/followup/espera-no-horario";
import { useT } from "@/hooks/i18n/useT";

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

/** Same pattern as the agent follow-up window: business days and business hours. */
const HORARIO_PADRAO: HorarioDaEspera = { start: "09:00", end: "18:00", weekdays: [1, 2, 3, 4, 5] };

/** The time when the wait may end (`wait.ate_o_horario`). */
export function HorarioDaEsperaEditor({
  value,
  onChange,
}: {
  value: HorarioDaEspera | null;
  onChange: (value: HorarioDaEspera | null) => void;
}) {
  const t = useT();
  const invalidRange = value !== null && value.end <= value.start;

  function patch(p: Partial<HorarioDaEspera>) {
    if (value === null) return;
    onChange({ ...value, ...p });
  }

  function toggleDay(day: number) {
    if (value === null) return;
    const active = value.weekdays.includes(day);
// Keep at least one day: removing the last one would leave the wait with no
// possible schedule, which the user would discover only when publishing.
    if (active && value.weekdays.length === 1) return;
    const weekdays = active
      ? value.weekdays.filter((d) => d !== day)
      : [...value.weekdays, day].sort((a, b) => a - b);
    patch({ weekdays });
  }

  function dayLabel(day: number): string {
// Intentionally literal: the Spanish gate detects each key used.
    switch (day) {
      case 0:
        return t("Sun");
      case 1:
        return t("Mon");
      case 2:
        return t("Tue");
      case 3:
        return t("Wed");
      case 4:
        return t("Thu");
      case 5:
        return t("Fri");
      case 6:
        return t("Sat");
      default:
        return "";
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-border/60 p-3" data-testid="wait-horario">
      <div className="flex items-center gap-2">
        <Switch
          id="wait-horario-ligado"
          checked={value !== null}
          onCheckedChange={(enabled) => onChange(enabled ? HORARIO_PADRAO : null)}
        />
        <Label htmlFor="wait-horario-ligado">{t("Only end the wait during business hours")}</Label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("If the wait ends outside these hours, the flow keeps waiting until the next opening. The organization's time zone applies.")}
      </p>

      {value !== null ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label htmlFor="wait-horario-inicio">{t("Start")}</Label>
              <Input
                id="wait-horario-inicio"
                type="time"
                value={value.start}
                onChange={(e) => patch({ start: e.target.value })}
                aria-invalid={invalidRange}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="wait-horario-fim">{t("End")}</Label>
              <Input
                id="wait-horario-fim"
                type="time"
                value={value.end}
                onChange={(e) => patch({ end: e.target.value })}
                aria-invalid={invalidRange}
              />
            </div>
          </div>
          {invalidRange ? <p className="text-xs text-destructive">{t("Invalid field.")}</p> : null}

          <div>
            <Label className="mb-1 block">{t("Days")}</Label>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((day) => {
                const active = value.weekdays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleDay(day)}
                    className={`rounded-md border px-2 py-1 text-xs ${
                      active ? "border-primary bg-primary/10 text-primary" : "border-border/60 text-muted-foreground"
                    }`}
                  >
                    {dayLabel(day)}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
