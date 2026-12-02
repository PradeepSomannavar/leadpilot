"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PISO_DE_TETO_CENTS } from "@/lib/agent-engine/edge/llm/orcamento";
import { useAiBudget, useUpdateBudget, type BudgetStatus } from "@/hooks/ai/useAiBudget";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  initialData?: BudgetStatus;
  isAdmin: boolean;
}

type Mode = BudgetStatus["enforcement_mode"];

const usd = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });

function fmtCents(cents: number): string {
  return usd.format((cents ?? 0) / 100);
}

function fmtData(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language, { dateStyle: "short", timeStyle: "short" });
}

function monthCurrent(languageLocal: string): string {
  const nowLocal = new Date();
  const nameLocal = new Date(Date.UTC(nowLocal.getUTCFullYear(), nowLocal.getUTCMonth(), 1)).toLocaleDateString(
    languageLocal,
    { month: "long", year: "numeric", timeZone: "UTC" },
  );
  return nameLocal;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function frameOfState(
  status: BudgetStatus,
  t: (text: string) => string = (textLocal) => textLocal,
  tagOfLanguage = "pt-BR",
): string {
  const effectiveIn = status.enforcement_effective_at;
  if (status.enforcement_mode === "off") {
    return t("This is just for tracking. The AI won't stop on its own due to spend.");
  }
  if (status.enforcement_mode === "avisar") {
    return `${t("We notify when it passes")} ${status.alarm_threshold_pct}% ${t("of the limit. The AI doesn't stop.")}`;
  }
  if (effectiveIn && new Date(effectiveIn).getTime() > Date.now()) {
    return `${t("The stop takes effect on")} ${fmtData(effectiveIn, tagOfLanguage)}. ${t("Until then, we'll just notify you.")}`;
  }
  return (
    `${t("The AI stops responding when it reaches")} ${fmtCents(status.monthly_limit_cents)}. ` +
    t(
      "When that happens, ongoing conversations go to the human support queue and return to automatic mode one by one, from each conversation's header.",
    )
  );
}

function noticeOfKey(status: BudgetStatus, t: (textLocal2: string) => string = (textLocal3) => textLocal3): string | null {
  if (status.enforcement_env === "off") {
    return t(
      "Spend protection is off in this installation. Whatever is chosen here won't take effect until someone turns it back on in Optional features › Behavior, in Admin.",
    );
  }
  if (status.enforcement_env === "avisar") {
    return t(
      'In this installation the protection only warns: even with "Stop the AI" chosen, it will keep responding. Whoever administers the installation set it up that way in Optional features › Behavior, in Admin.',
    );
  }
  return null;
}

const NOTICE_OF_MEASUREMENT =
  "Part of what the AI spent this month isn't included in this total: the product doesn't know the price of the model in use yet, so the number below is LOWER than the real one and the stop at the limit may not happen. In the meantime, track the spend directly on your AI provider's dashboard.";

export function BudgetCard({ initialData, isAdmin }: Props) {
  const tagOfLanguageLocal = useTagDeIdioma();
  const t = useT();
  const q = useAiBudget({ initialData });
  const status = q.data;

  if (!status) {
    return (
      <Card className="p-4">
        <p className="text-sm text-muted-foreground">{t("Loading budget...")}</p>
      </Card>
    );
  }

  const limit = status.monthly_limit_cents;
  const consumed = status.current_month_consumed_cents;
  const pct = clamp(status.pct, 0, 100);
  const overLimit = status.pct >= 100;
  const key = noticeOfKey(status, t);

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight">{t("Monthly AI budget")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Spend of")} {monthCurrent(tagOfLanguageLocal)} ·{" "}
            {t("amounts in dollars (the currency the AI provider charges in)")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status.blocked_now && <Badge variant="destructive">{t("AI stopped due to spend")}</Badge>}
          {!status.blocked_now && overLimit && limit > 0 && (
            <Badge variant="secondary">{t("Went over the limit")}</Badge>
          )}
          {isAdmin && <EditBudgetDialog status={status} />}
        </div>
      </div>

      {key && (
        <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200">
          {key}
        </p>
      )}

      {status.gasto_incompleto && (
        <p
          data-testid="aviso-medicao-incompleta"
          className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200"
        >
          {t(NOTICE_OF_MEASUREMENT)}
        </p>
      )}

      <div className="mt-4 space-y-2">
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={`h-full transition-all ${
              status.pct >= 100
                ? "bg-destructive"
                : status.pct >= status.alarm_threshold_pct
                  ? "bg-amber-500"
                  : "bg-primary"
            }`}
            style={{ width: `${pct}%` }}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            role="progressbar"
          />
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span>
            <strong>{fmtCents(consumed)}</strong>
            {limit > 0 ? (
              <>
                {" "}
                {t("spent of")} {fmtCents(limit)}
              </>
            ) : (
              <> {t("spent this month")}</>
            )}
          </span>
          <span className="text-muted-foreground">
            {limit > 0 ? (
              <>
                {status.pct.toFixed(0)}% {t("of the limit")} · {frameOfState(status, t, tagOfLanguageLocal)}
              </>
            ) : (
              t("No limit set — the AI won't stop on its own due to spend.")
            )}
          </span>
        </div>
      </div>
    </Card>
  );
}

function OptionOfMode({
  valor: valueLocal,
  atual: current,
  titulo: title,
  corpo: body,
  onPick,
  disabled,
  motivoBloqueado: reasonBlocked,
}: {
  valor: Mode;
  atual: Mode;
  titulo: string;
  corpo: string;
  onPick: (v: Mode) => void;
  disabled: boolean;
  motivoBloqueado?: string;
}) {
  const marked = current === valueLocal;
  return (
    <label
      data-testid={`opcao-orcamento-${valueLocal}`}
      data-marcada={marked ? "sim" : "nao"}
      className={`flex items-start gap-3 rounded-lg border p-3 transition-colors ${
        disabled
          ? "cursor-not-allowed border-border opacity-60"
          : marked
            ? "cursor-pointer border-primary bg-primary/5"
            : "cursor-pointer border-border hover:bg-muted/40"
      }`}
    >
      <input
        type="radio"
        name="orcamento-modo"
        value={valueLocal}
        checked={marked}
        onChange={() => onPick(valueLocal)}
        disabled={disabled}
        className="mt-1 h-4 w-4 shrink-0 accent-primary"
        aria-label={title}
      />
      <span className="space-y-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{body}</span>
        {disabled && reasonBlocked && (
          <span className="block text-xs text-amber-700 dark:text-amber-300">
            {reasonBlocked}
          </span>
        )}
      </span>
    </label>
  );
}

function EditBudgetDialog({ status }: { status: BudgetStatus }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const update = useUpdateBudget();
  const [limitUsd, setLimitUsd] = useState<string>(
    (status.monthly_limit_cents / 100).toFixed(2),
  );
  const [thresholdPct, setThresholdPct] = useState<number>(status.alarm_threshold_pct);
  const [mode, setMode] = useState<Mode>(status.enforcement_mode);
  const [immediate, setImmediate] = useState(false);

  useEffect(() => {
    if (open) {
      setLimitUsd((status.monthly_limit_cents / 100).toFixed(2));
      setThresholdPct(status.alarm_threshold_pct);
      setMode(status.enforcement_mode);
      setImmediate(false);
    }
  }, [open, status]);

  const typed = limitUsd.trim();
  const valueUsd = typed === "" ? Number.NaN : Number(typed.replace(",", "."));
  const centsValidItems = Number.isFinite(valueUsd) && valueUsd >= 0;
  const centsTyped = centsValidItems ? Math.round(valueUsd * 100) : 0;
  const limitToCopy = centsValidItems ? centsTyped : status.monthly_limit_cents;

  const skipStep = status.enforcement_mode === "off";
  const limitInsufficient = mode !== "off" && centsValidItems && centsTyped < PISO_DE_TETO_CENTS;
  const arming = mode === "bloquear" && status.enforcement_mode !== "bloquear";
  const thresholdEffective = Number.isFinite(thresholdPct)
    ? clamp(Math.round(thresholdPct), 50, 99)
    : status.alarm_threshold_pct;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!centsValidItems || limitInsufficient) return;
    update.mutate(
      {
        enforcement_mode: mode,
        monthly_limit_cents: centsTyped,
        alarm_threshold_pct: thresholdEffective,
        ...(arming && immediate ? { confirmar_imediato: true } : {}),
      },
      { onSuccess: () => setOpen(false) },
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {t("Edit limit")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("AI budget")}</DialogTitle>
          <DialogDescription>
            {t(
              "Choose what happens when the month's spend reaches the limit. Amounts are in dollars — that's the currency the AI provider charges in.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <OptionOfMode
              valor="off"
              atual={mode}
              onPick={setMode}
              disabled={update.isPending}
              titulo={t("Just monitor")}
              corpo={t("The AI never stops due to spend. You see the number on this screen and decide what to do.")}
            />
            <OptionOfMode
              valor="avisar"
              atual={mode}
              onPick={setMode}
              disabled={update.isPending}
              titulo={`${t("Notify me when it passes")} ${thresholdEffective}% ${t("of")} ${fmtCents(limitToCopy)}`}
              corpo={t("We open a notification in the Notification center. The AI keeps responding normally.")}
            />
            <OptionOfMode
              valor="bloquear"
              atual={mode}
              onPick={setMode}
              disabled={update.isPending || skipStep}
              titulo={`${t("Stop the AI when it reaches")} ${fmtCents(limitToCopy)}`}
              corpo={
                t(
                  'Ongoing conversations go to the human support queue — no one is left without a response, but someone has to reply. Each one returns to automatic mode via the "Return to automatic" button in its header.',
                ) +
                (status.gasto_incompleto
                  ? " " +
                    t(
                      "⚠️ Attention: the product doesn't know the price of the model in use yet, so the measured spend is lower than the real one and this stop may not trigger.",
                    )
                  : "")
              }
              {...(skipStep
                ? {
                    motivoBloqueado: t(
                      'Available after saving "Notify me" — and once you arm the stop, it only takes effect 72 hours later.',
                    ),
                  }
                : {})}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="limit-usd">{t("Monthly limit (US$)")}</Label>
            <Input
              id="limit-usd"
              type="number"
              min={0}
              step="0.01"
              value={limitUsd}
              onChange={(e) => setLimitUsd(e.target.value)}
              aria-invalid={limitInsufficient || !centsValidItems}
            />
            {limitInsufficient && (
              <p className="text-xs text-destructive">
                {t("To notify or stop at the limit, it needs to be at least")}{" "}
                {fmtCents(PISO_DE_TETO_CENTS)} {t("per month. Below that it isn't a budget of")}{" "}
                {t(
                  'a conversation — it\'s a typo. If you just want to track spending with no limit, choose "Just track".',
                )}
              </p>
            )}
          </div>

          {mode !== "off" && (
            <div className="space-y-1.5">
              <Label htmlFor="threshold-pct">{t("Notify when it reaches (% of the limit)")}</Label>
              <Input
                id="threshold-pct"
                type="number"
                min={50}
                max={99}
                step={1}
                value={thresholdPct}
                onChange={(e) => setThresholdPct(Number(e.target.value))}
              />
            </div>
          )}

          {arming && (
            <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs">
                {t("The stop takes effect")} <strong>72 {t("hours")}</strong> {t("after saving. It's the time for you to see the alert arrive before any conversation stalls.")}
              </p>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={immediate}
                  onChange={(e) => setImmediate(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                {t("Take effect now, without waiting the 72 hours")}
              </label>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={update.isPending}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={update.isPending || !centsValidItems || limitInsufficient}>
              {update.isPending ? t("Saving...") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
