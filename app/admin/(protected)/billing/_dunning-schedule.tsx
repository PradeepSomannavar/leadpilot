"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

const MIN_DAYS = 5;
const MAX_DAYS = 30;

/** The Dunning schedule (spec §7g, D-5): the grace period and the timeline the company will experience. */
export function BillingDunningSchedule({ tolerancia: graceDays }: { tolerancia: number }) {
  const t = useT();
  const router = useRouter();
  const [daysInput, setDaysInput] = useState(String(graceDays));
  const [busy, setBusy] = useState(false);
  const n = Number(daysInput);
  const valido = Number.isInteger(n) && n >= MIN_DAYS && n <= MAX_DAYS;
  const effectiveDays = valido ? n : graceDays;

  async function saveSchedule() {
    setBusy(true);
    try {
      await apiClient.patch("/api/v1/admin/billing/dunning-schedule", { tolerancia_dias: n });
      toast.success(t("Dunning schedule saved."));
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-2xl space-y-4 p-6">
      <div className="space-y-1">
        <Label htmlFor="tolerancia">{t("Grace days")}</Label>
        <Input id="tolerancia" type="number" min={MIN_DAYS} max={MAX_DAYS} value={daysInput} onChange={(e) => setDaysInput(e.target.value)} className="w-28" />
        <p className="text-xs text-muted-foreground">{t("From 5 to 30 days. Below 5, someone paying by bank slip (boleto) on a Friday would be suspended before the payment clears.")}</p>
      </div>
      <ol className="space-y-1 text-sm">
        <li>{t("Day 0: payment-not-detected notice, with the link to pay.")}</li>
        <li>{t("Day {n}: final notice, with the suspension date.").replace("{n}", String(effectiveDays - 2))}</li>
        <li>{t("Day {n} (and at least 48 hours after the final notice): the company is suspended.").replace("{n}", String(effectiveDays))}</li>
        <li>{t("Paid: it starts working again on its own, right away, without triggering what was on hold.")}</li>
      </ol>
      <p className="text-xs text-muted-foreground">
        {t("This grace period is for late payments. A free trial that ends without payment doesn't wait for it: the final notice goes out at the end of the trial and the suspension happens 48 hours later.")}
      </p>
      <Button disabled={busy || !valido} onClick={() => void saveSchedule()}>
        {t("Save dunning schedule")}
      </Button>
    </Card>
  );
}
