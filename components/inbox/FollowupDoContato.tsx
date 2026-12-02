"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { rotuloDoStatus, tomDoStatus } from "@/lib/followup/eventos-legiveis";

type EnrollmentRow = {
  id: string;
  pointer_id: string;
  contact_id: string;
  status: string;
  started_at: string;
  updated_at: string;
};

type FlowRow = {
  id: string;
  name: string;
  status: string;
  active_version_id: string | null;
};

const STATUS_THAT_OCCUPY_A_SLOT = ["active", "waiting_reply", "paused_handoff", "paused_manual"];

const STATUS_DORMANT = "dormente";

interface Props {
  contactId: string;
  conversationId?: string | null;
  somenteLeitura: boolean;
  podeParar: boolean;
}

function listOf<T>(valueLocal: unknown): T[] {
  return Array.isArray(valueLocal) ? (valueLocal as T[]) : [];
}

export function FollowupDoContato({
  contactId,
  conversationId = null,
  somenteLeitura: onlyRead,
  podeParar: canStop,
}: Props) {
  const t = useT();
  const [ofContact, setOfContact] = useState<EnrollmentRow[] | null>(null);
  const [canEnroll, setCanEnroll] = useState(false);
  const [flows, setFlows] = useState<FlowRow[] | null>(null);
  const [errorLocal, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!contactId) return;
    let canceled = false;
    setError(false);
    async function load() {
      try {
        const [rEnroll, rFlows] = await Promise.all([
          apiClient.get<{ data: EnrollmentRow[]; meta?: { pode_inscrever?: boolean } }>(
            `/api/v1/ai/followups/enrollments?contact_id=${encodeURIComponent(contactId)}`,
          ),
          apiClient.get<{ data: FlowRow[] }>("/api/v1/ai/followup-flows"),
        ]);
        if (canceled) return;
        setOfContact(listOf<EnrollmentRow>(rEnroll.data).filter((e) => e.contact_id === contactId));
        setCanEnroll(rEnroll.meta?.pode_inscrever === true);
        setFlows(listOf(rFlows.data));
      } catch {
        if (canceled) return;
        setError(true);
        setOfContact(null);
        setFlows(null);
        setCanEnroll(false);
      }
    }
    void load();
    return () => {
      canceled = true;
    };
  }, [contactId, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  const live = (ofContact ?? []).find((e) => STATUS_THAT_OCCUPY_A_SLOT.includes(e.status)) ?? null;
  const dormant = live ? null : ((ofContact ?? []).find((e) => e.status === STATUS_DORMANT) ?? null);
  const displayed = live ?? dormant;
  const flowsActiveItems = (flows ?? []).filter((f) => f.status === "active" && f.active_version_id);
  const nameOfFlow = (pointerId: string) => (flows ?? []).find((f) => f.id === pointerId)?.name ?? null;

  const start = useCallback(async () => {
    if (!chosen) return;
    setSaving(true);
    try {
      await apiClient.post("/api/v1/ai/followups/enrollments", {
        pointer_id: chosen,
        contact_id: contactId,
        ...(conversationId ? { conversation_id: conversationId } : {}),
      });
      toast.success(t("Follow-up started."));
      setChosen("");
      reload();
    } catch (errorLocal2) {
      toast.error(
        errorLocal2 instanceof ApiError && errorLocal2.code === "service_channel_not_found"
          ? t("Connect a WhatsApp number before starting the follow-up.")
          : t("We couldn't start the follow-up."),
      );
    } finally {
      setSaving(false);
    }
  }, [chosen, contactId, conversationId, t, reload]);

  const stop = useCallback(async () => {
    if (!displayed) return;
    setSaving(true);
    try {
      await apiClient.post(`/api/v1/ai/followups/enrollments/${displayed.id}/cancel`, {});
      toast.success(t("Follow-up ended."));
      reload();
    } catch {
      toast.error(t("We couldn't end the follow-up."));
    } finally {
      setSaving(false);
    }
  }, [displayed, t, reload]);

  if (!contactId) return null;
  const loading = !errorLocal && (ofContact === null || flows === null);
  if (loading) return <Skeleton className="h-14 w-full" data-testid="inbox-followup-carregando" />;
  if (errorLocal) return null;
  const canStart = !live && !onlyRead && canEnroll && flowsActiveItems.length > 0;
  if (!displayed && !canStart) return null;

  return (
    <section data-testid="inbox-followup">
      <h3 className="text-xs font-semibold text-text">{t("Follow-up")}</h3>
      {displayed && (
        <div className="mt-2 rounded-md border border-border p-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium">
              {nameOfFlow(displayed.pointer_id) ?? t("Follow-up flow")}
            </span>
            <Badge variant={tomDoStatus(displayed.status)}>{rotuloDoStatus(displayed.status, t)}</Badge>
          </div>
          {displayed && canStop && (
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              data-testid="parar-followup"
              disabled={saving}
              onClick={stop}
            >
              {t("Stop follow-up")}
            </Button>
          )}
        </div>
      )}
      {canStart && (
        <div className="mt-2 space-y-2">
          <select
            aria-label={t("Follow-up flow")}
            data-testid="escolher-fluxo-followup"
            className="h-11 w-full rounded-md border bg-background p-2 text-xs lg:h-auto"
            value={chosen}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">{t("Choose the flow")}</option>
            {flowsActiveItems.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            data-testid="iniciar-followup"
            disabled={saving || !chosen}
            onClick={start}
          >
            {t("Start follow-up")}
          </Button>
        </div>
      )}
    </section>
  );
}
