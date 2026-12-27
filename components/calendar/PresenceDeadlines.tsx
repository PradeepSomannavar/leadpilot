"use client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { apiClient } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { showApiError } from "@/components/feedback/ApiErrorToast";
type Config = {
  confirmation_delay_minutes: number;
  unknown_protection_minutes: number;
  pending_expires_after_minutes: number;
};
export function AttendanceConfirmationTiming({ podeEditar }: { podeEditar: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Config | null>(null);
  const query = useQuery({
    queryKey: ["agenda", "configuracao"],
    queryFn: async () =>
      (await apiClient.get<{ data: Config }>("/api/v1/calendar/configuration")).data,
  });
  const mutation = useMutation({
    mutationFn: (value: Config) => apiClient.patch("/api/v1/calendar/configuration", value),
    onSuccess: () => {
      setDraft(null);
      void qc.invalidateQueries({ queryKey: ["agenda", "configuracao"] });
    },
    onError: showApiError,
  });
  const value = draft ?? query.data;
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h2 className="font-semibold">{t("Attendance confirmation")}</h2>
      <p className="text-sm text-text-muted">
        {t(
          "After the appointment, ask the team to confirm. Without confirmation, the system keeps attendance as unknown and never assumes a no-show.",
        )}
      </p>
      {query.isError ? (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t("Try again")}
        </Button>
      ) : value ? (
        <>
          <label className="block">
            {t("Ask for confirmation after the end (minutes)")}
            <input
              aria-label={t("Ask for confirmation after the end (minutes)")}
              className="ml-2 w-24 rounded-md border p-2"
              type="number"
              min={1}
              max={10080}
              disabled={!podeEditar}
              value={value.confirmation_delay_minutes}
              onChange={(e) =>
                setDraft({ ...value, confirmation_delay_minutes: Number(e.target.value) })
              }
            />
          </label>
          <label className="block">
            {t("Protect from follow-up messages for silence after the end (minutes)")}
            <input
              aria-label={t("Protect from follow-up messages for silence after the end (minutes)")}
              className="ml-2 w-24 rounded-md border p-2"
              type="number"
              min={1}
              max={10080}
              disabled={!podeEditar}
              value={value.unknown_protection_minutes}
              onChange={(e) =>
                setDraft({ ...value, unknown_protection_minutes: Number(e.target.value) })
              }
            />
          </label>
          <p className="text-sm">
            {t(
              "When this deadline ends, the pending item stays visible. Another active appointment still protects the contact.",
            )}
          </p>
          {/*
            Prazo de coisa diferente das duas de cima: elas tratam do DEPOIS do
            compromisso (compareceu ou não); esta trata do ANTES — do pedido que
            ainda não foi confirmado e está segurando o horário.
          */}
          <label className="block">
            {t("Release the time slot for an unconfirmed request after (minutes)")}
            <input
              aria-label={t("Release the time slot for an unconfirmed request after (minutes)")}
              className="ml-2 w-24 rounded-md border p-2"
              type="number"
              min={15}
              max={10080}
              disabled={!podeEditar}
              value={value.pending_expires_after_minutes}
              onChange={(e) =>
                setDraft({ ...value, pending_expires_after_minutes: Number(e.target.value) })
              }
            />
          </label>
          <p className="text-sm text-text-muted">
            {t(
              "Only applies to appointment types that require confirmation. While the request is pending, the time slot stays reserved and no one else can take it; once the deadline passes without a decision, it's offered again. The client isn't notified, and the request stays in the queue.",
            )}
          </p>
          {podeEditar ? (
            <Button disabled={!draft || mutation.isPending} onClick={() => mutation.mutate(value)}>
              {t("Save deadlines")}
            </Button>
          ) : null}
          {mutation.isSuccess && !draft ? <p role="status">{t("Deadlines saved.")}</p> : null}
        </>
      ) : (
        <p>{t("Loading…")}</p>
      )}
    </section>
  );
}
