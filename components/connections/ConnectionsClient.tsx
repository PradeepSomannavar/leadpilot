"use client";

import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import type { ChannelRoutingSettings } from "@/lib/routing/channel-policies";
import { toast } from "sonner";

import type { ChannelDeletionImpact } from "@/app/api/v1/channel-sessions/[id]/route";
import type { BulkPauseResult } from "@/app/api/v1/channel-sessions/disabled/route";
import { copyToClipboard } from "@/lib/clipboard";
import { randomId } from "@/lib/random-id";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  channelLabel,
  useChannelSessions,
  type ChannelSession,
} from "@/hooks/channels/useChannelSessions";
import {
  CHANNEL_PROVIDER_SOCIAL,
  DEFAULT_CHANNEL_PROVIDER,
  capabilitiesOf,
} from "@/lib/channels/capabilities";
import type { ChannelProvider } from "@/lib/channels/capabilities";
import { usePacingKnobs } from "@/hooks/channels/usePacingKnobs";
import { AntiBanSheet } from "./AntiBanSheet";
import { GroupsSheet } from "./GroupsSheet";
import { PairingOptions } from "./PairingOptions";
import { ChannelKnowledgeCollection } from "./ChannelArchive";
import { ChannelHistory } from "./ChannelHistory";
import { ChannelAiAccess } from "./ChannelAiAccess";
import { IntegrationTarget } from "./IntegrationInstructions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  Pause,
  Phone,
  Play,
  Plus,
  ShieldCheck,
  Trash,
  UsersThree,
  Warning,
} from "@/lib/ui/icons";
import { channelDisabled } from "@/lib/channels/desativado";
import { readChannelState } from "@/lib/channels/state";
import { templateSource } from "@/lib/channels/templates-source";
import { useT } from "@/hooks/i18n/useT";
import { PauseSchedule } from "@/components/connections/PauseSchedule";
import { RenameConnection } from "./RenameConnection";
import { NumberDefect, defectiveNumber } from "./NumberIssue";

type Variant = "success" | "warning" | "error" | "neutral";

function statusInfo(
  status: string,
  t: (text: string) => string,
): { label: string; variant: Variant } {
  const l = readChannelState(status);
  return { label: t(l.rotulo), variant: l.tom };
}

function errMsg(err: unknown, fallback: string, t: (textLocal: string) => string): string {
  return err instanceof ApiError && err.message ? t(err.message) : t(fallback);
}

function dependsOfTransport(c: ChannelSession): boolean {
  return Boolean(c.waha_session_name);
}

function isChannelOfficial(c: ChannelSession): boolean {
  return templateSource(c.provider) === "oficial";
}

function count(
  n: number,
  singular: string,
  plural: string,
  t: (textLocal2: string) => string,
): string | null {
  if (n <= 0) return null;
  return `${n} ${t(n === 1 ? singular : plural)}`;
}

function enumerate(parts: (string | null)[], t: (textLocal3: string) => string): string {
  const useful = parts.filter((p): p is string => p !== null);
  const last = useful.pop() ?? "";
  return useful.length > 0 ? `${useful.join(", ")} ${t("and")} ${last}` : last;
}

export function bulkPauseMessages(
  result: BulkPauseResult,
  t: (textLocal4: string) => string = (textLocal5) => textLocal5,
): { sucesso: string | null; erro: string | null } {
  const { disabled: pause } = result;

  const counts: (string | null)[] = [
    result.alterados > 0
      ? count(
          result.alterados,
          pause ? "channel paused now" : "channel resumed now",
          pause ? "channels paused now" : "channels resumed now",
          t,
        )
      : null,
    result.jaEstavam > 0
      ? count(
          result.jaEstavam,
          pause ? "channel was already paused" : "channel was already resumed",
          pause ? "channels were already paused" : "channels were already resumed",
          t,
        )
      : null,
    result.arquivados > 0
      ? count(result.arquivados, "archived channel is left out", "archived channels are left out", t)
      : null,
  ];
  const changed = enumerate(counts, t);

  if (result.falharam.length > 0) {
    const failed =
      `${pause ? t("We couldn't pause") : t("We couldn't resume")} ` +
      `${count(result.falharam.length, "channel", "channels", t)}: ${result.falharam.join(", ")}.`;
    return { sucesso: null, erro: changed ? `${failed} ${changed}.` : failed };
  }

  if (!changed) return { sucesso: null, erro: null };
  const head = result.alterados > 0 ? t("Done:") : t("Nothing changed:");
  return { sucesso: `${head} ${changed}.`, erro: null };
}

export function ConnectionsClient({ wahaConfigured }: { wahaConfigured: boolean }) {
  const tagOfLanguage = useLanguageTag();
  const t = useT();
  const qc = useQueryClient();
  const {
    data: sessions,
    isLoading,
    isError,
    schemaOutdated,
  } = useChannelSessions({ refetchInterval: 10_000 });
  const [busyId, setBusyId] = useState<string | null>(null);
  const createKey = useRef<string | null>(null);
  const [connectionDetail, setConnectionDetail] = useState<string | null>(null);
  const routing = useQuery({ queryKey: ["channel-routing-settings"], queryFn: () => apiClient.get<{ data: ChannelRoutingSettings }>("/api/v1/settings/routing/channels") });
  const [creating, setCreating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [qr, setQr] = useState<{ sessionId: string; title: string } | null>(null);
  const [antiBanId, setAntiBanId] = useState<string | null>(null);
  const [groupsId, setGroupsId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<ChannelSession | null>(null);
  const pacingItems = usePacingKnobs().data?.items ?? [];

  const list = (sessions ?? []).filter((session) => session.provider !== CHANNEL_PROVIDER_SOCIAL);
  const toPause = list.filter((c) => !channelDisabled(c.metadata));
  const toResume = list.filter((c) => channelDisabled(c.metadata));

  const invalidate = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["channel-sessions"] });
    void qc.invalidateQueries({ queryKey: ["pacing-knobs"] });
  }, [qc]);

  const runHealthCheck = useCallback(
    async (list: ChannelSession[]) => {
      if (!wahaConfigured || list.length === 0) return;
      setChecking(true);
      try {
        await Promise.allSettled(
          list.map((c) => apiClient.get(`/api/v1/channel-sessions/${c.id}`)),
        );
        invalidate();
      } finally {
        setChecking(false);
      }
    },
    [wahaConfigured, invalidate],
  );

  const didInitialCheck = useRef(false);
  useEffect(() => {
    if (didInitialCheck.current || !sessions || sessions.length === 0) return;
    didInitialCheck.current = true;
    void runHealthCheck(sessions);
  }, [sessions, runHealthCheck]);

  const handleConnectNew = useCallback(async () => {
    setCreating(true);
    setConnectionDetail(null);
    try {
      const res = await apiClient.post<{ data: ChannelSession }>(
        "/api/v1/channel-sessions",
        {},
        { idempotencyKey: createKey.current ??= randomId(), timeoutMs: 120_000 },
      );
      invalidate();
      createKey.current = null;
      setQr({ sessionId: res.data.id, title: t("Connect new WhatsApp") });
    } catch (err) {
      toast.error(errMsg(err, "Couldn't start the connection.", t));
      if (err instanceof ApiError) setConnectionDetail(JSON.stringify({ code: err.code, request_id: err.requestId, ...err.details }, null, 2));
      invalidate();
    } finally {
      setCreating(false);
    }
  }, [invalidate, t]);

  const handleReconnect = useCallback(
    async (c: ChannelSession) => {
      setBusyId(c.id);
      try {
        await apiClient.post(`/api/v1/channel-sessions/${c.id}/reconnect`, {});
        invalidate();
        setQr({ sessionId: c.id, title: `${t("Reconnect")} ${channelLabel(c, t)}` });
      } catch (err) {
        toast.error(errMsg(err, "Couldn't reconnect.", t));
      } finally {
        setBusyId(null);
      }
    },
    [invalidate, t],
  );

  const forcePair = useCallback(
    async (sessionId: string) => {
      await apiClient.post(`/api/v1/channel-sessions/${sessionId}/reconnect`, { force: true });
      invalidate();
    },
    [invalidate],
  );

  const handleToggleDisabled = useCallback(
    async (c: ChannelSession) => {
      const disable = !channelDisabled(c.metadata);
      setBusyId(c.id);
      try {
        await apiClient.patch(`/api/v1/channel-sessions/${c.id}/disabled`, { disabled: disable });
        toast.success(disable ? t("Channel paused.") : t("Channel resumed."));
        invalidate();
      } catch (err) {
        toast.error(errMsg(err, "We couldn't change the channel's state.", t));
      } finally {
        setBusyId(null);
      }
    },
    [invalidate, t],
  );

  const [batchBusy, setBatchBusy] = useState(false);
  const handleBatch = useCallback(
    async (pauseLocal: boolean) => {
      const target = (pauseLocal ? toPause : toResume).map((c) => c.id);
      if (target.length === 0) return;
      setBatchBusy(true);
      try {
        const res = await apiClient.patch<{ data: BulkPauseResult }>(
          "/api/v1/channel-sessions/disabled",
          { disabled: pauseLocal, ids: target },
        );
        const phrases = bulkPauseMessages(res.data, t);
        if (phrases.erro) toast.error(phrases.erro);
        else if (phrases.sucesso) toast.success(phrases.sucesso);
      } catch (err) {
        toast.error(errMsg(err, "We couldn't change the channels' state.", t));
      } finally {
        setBatchBusy(false);
        invalidate();
      }
    },
    [toPause, toResume, invalidate, t],
  );

  const handleDeleted = useCallback(() => {
    setToDelete(null);
    invalidate();
  }, [invalidate]);

  const handleConnected = useCallback(() => {
    toast.success(t("WhatsApp connected!"));
    setQr(null);
    invalidate();
  }, [invalidate, t]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {isError
            ? t("Couldn't load your numbers.")
            : list.length === 0
              ? t("No numbers connected yet.")
              : `${list.length} ${list.length === 1 ? t("number connected") : t("numbers connected")}.`}
        </p>
        <div className="flex flex-wrap gap-2">
          {list.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={checking || !wahaConfigured}
              onClick={() => void runHealthCheck(list)}
            >
              <ArrowsClockwise
                size={14}
                className={checking ? "animate-spin" : undefined}
                aria-hidden
              />
              {t("Refresh health")}
            </Button>
          )}
          {toPause.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={batchBusy}
              onClick={() => void handleBatch(true)}
            >
              {batchBusy ? (
                <CircleNotch size={14} className="animate-spin" aria-hidden />
              ) : (
                <Pause size={14} aria-hidden />
              )}
              {t("Pause all")} ({toPause.length})
            </Button>
          )}
          {toResume.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={batchBusy}
              onClick={() => void handleBatch(false)}
            >
              {batchBusy ? (
                <CircleNotch size={14} className="animate-spin" aria-hidden />
              ) : (
                <Play size={14} aria-hidden />
              )}
              {t("Resume all")} ({toResume.length})
            </Button>
          )}
          <PauseSchedule canais={list} />
          <Button size="sm" disabled={creating || !wahaConfigured} onClick={handleConnectNew}>
            {creating ? (
              <CircleNotch size={14} className="animate-spin" aria-hidden />
            ) : (
              <Plus size={14} aria-hidden />
            )}
            {t("Connect new WhatsApp")}
          </Button>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        {t("New channels start in test mode, with no automatic replies until you authorize numbers or open it to the public.")}
      </p>

      {list.length > 0 ? (
        <IntegrationTarget
          campos={[]}
          ajuda={
            <div className="space-y-1.5">
              <p>
                {t(
                  "On the QR channel, the credential is internal to this installation and doesn't work outside it. To connect another CRM to the same number, connect it with its own session (new QR).",
                )}
              </p>
              <p>
                {t(
                  "Two linked devices receive the same messages — if both have automated support, the client may get a duplicate reply.",
                )}
              </p>
            </div>
          }
          aviso={
            <>
              {t("Don't share this session.")}{" "}
              {t("Create a separate QR connection on the other system.")}
            </>
          }
        />
      ) : null}
      {connectionDetail && <details className="rounded-md border p-3 text-sm"><summary>{t("Details for support")}</summary><pre className="mt-2 whitespace-pre-wrap break-words">{connectionDetail}</pre><Button variant="outline" size="sm" onClick={async () => {
        if (await copyToClipboard(connectionDetail)) toast.success(t("Copied!"));
        else toast.error(t("Couldn't copy. Select and copy manually."));
      }}>{t("Copy details")}</Button></details>}
      <Link href="/app/settings/customer-service" className="text-sm underline max-md:flex max-md:min-h-11 max-md:items-center">{t("Configure owners by number")}</Link>
      {!wahaConfigured && (
        <div className="rounded-md border border-warning bg-warning-bg p-4 text-sm text-warning-fg">
          <p className="font-medium">{t("The WhatsApp service isn't configured.")}</p>
          <p className="mt-1">
            {t("The service address and key are missing (")}
            <code>WAHA_API_BASE_URL</code> {t("and")} <code>WAHA_API_KEY</code>
            {t(
              ") from this installation's environment variables. Until then, you can't connect, reconnect, or delete numbers paired by QR — deleting a number also disconnects it from the device, and without the service that can't happen.",
            )}
          </p>
          <p className="mt-1">
            {t("If you run everything on the same machine, the container comes up with")}{" "}
            <code>docker compose up -d waha</code>
            {t(
              ". We've also seen the opposite case: the container up and running with the configured address pointing to a place that doesn't exist — bringing the container up again doesn't fix that.",
            )}
          </p>
        </div>
      )}

      {schemaOutdated && (
        <div className="rounded-md border border-warning bg-warning-bg p-4 text-sm text-warning-fg">
          <p className="font-medium">{t("This installation's database is behind.")}</p>
          <p className="mt-1">
            {t(
              "The migration that records deleted channels hasn't been applied yet. Until then, a number you delete will keep showing up in this list.",
            )}
          </p>
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">{t("Loading connections…")}</p>
      ) : isError ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <Warning size={28} className="text-error-fg" aria-hidden />
          <p className="text-sm text-error-fg">
            {t(
              "Couldn't load your numbers — this list isn't showing what actually exists.",
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              "Don't connect a new number because of this: reload the page. If it persists, the system's server is down.",
            )}
          </p>
        </Card>
      ) : list.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <Phone size={28} className="text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">
            {t("Connect your first WhatsApp number to start handling conversations.")}
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {list.map((c) => {
            const info = defectiveNumber(c.status, c.status_reason)
              ? { label: t("Warning"), variant: "warning" as const }
              : statusInfo(c.status, t);
            const paused = channelDisabled(c.metadata);
            const policy = routing.data?.data?.channels?.find((channel) => channel.id === c.id);
            const liveInTransport = dependsOfTransport(c);
            const canDelete = wahaConfigured || !liveInTransport;
            return (
              <Card key={c.id} className="flex flex-col gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Phone size={16} className="text-muted-foreground" aria-hidden />
                      <span className="truncate text-sm font-medium">{channelLabel(c, t)}</span>
                      {isChannelOfficial(c) && (
                        <Badge variant="default" className="shrink-0">
                          {t("Official API")}
                        </Badge>
                      )}
                    </div>
                    {c.phone_number && c.display_name && (
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {c.phone_number}
                      </p>
                    )}
                  </div>
                  <Badge variant={info.variant}>{info.label}</Badge>
                  {paused && <Badge variant="neutral">{t("Paused")}</Badge>}
                </div>
                <NumberDefect status={c.status} motivo={c.status_reason} />
                <p className="text-[11px] text-muted-foreground">
                  {c.last_health_check_at
                    ? `${t("Verified")} ${new Date(c.last_health_check_at).toLocaleString(tagOfLanguage)}`
                    : t("Not verified yet")}
                </p>
                <ChannelAiAccess channelId={c.id} />
                {dependsOfTransport(c) && <ChannelKnowledgeCollection channelId={c.id} />}
                {dependsOfTransport(c) && <ChannelHistory channelId={c.id} />}
                <p className="text-xs text-muted-foreground">{t(!policy ? "Check the owners in Support." : policy.mode === "legacy_unconfigured" ? "Uses all eligible agents in the organization." : policy.mode === "restricted_empty" ? "Nobody configured — conversations will stay in the queue." : "Only the selected people receive this number.")}</p>
                <div className="mt-auto flex flex-wrap gap-2">
                  <RenameConnection
                    channelId={c.id}
                    currentName={c.display_name}
                    onSaved={() => qc.invalidateQueries({ queryKey: ["channel-sessions"] })}
                  />
                  {liveInTransport && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === c.id || !wahaConfigured}
                      onClick={() => handleReconnect(c)}
                    >
                      {busyId === c.id ? (
                        <CircleNotch size={14} className="animate-spin" aria-hidden />
                      ) : (
                        <ArrowsClockwise size={14} aria-hidden />
                      )}
                      {t("Reconnect")}
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => setAntiBanId(c.id)}>
                    <ShieldCheck size={14} aria-hidden />
                    {t("Send protection")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busyId === c.id}
                    aria-label={
                      paused
                        ? `${t("Resume")} ${channelLabel(c, t)}`
                        : `${t("Pause")} ${channelLabel(c, t)}`
                    }
                    onClick={() => void handleToggleDisabled(c)}
                  >
                    {busyId === c.id ? (
                      <CircleNotch size={14} className="animate-spin" aria-hidden />
                    ) : paused ? (
                      <Play size={14} aria-hidden />
                    ) : (
                      <Pause size={14} aria-hidden />
                    )}
                    {paused ? t("Resume") : t("Pause")}
                  </Button>
                  {capabilitiesOf((c.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider).groups !==
                    "none" && (
                    <Button variant="outline" size="sm" onClick={() => setGroupsId(c.id)}>
                      <UsersThree size={14} aria-hidden />
                      {t("Groups")}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canDelete}
                    aria-label={
                      canDelete
                        ? `${t("Delete")} ${channelLabel(c, t)}`
                        : `${t("Delete")} ${channelLabel(c, t)} — ${t("unavailable while the WhatsApp service isn't active")}`
                    }
                    onClick={() => setToDelete(c)}
                  >
                    <Trash size={14} aria-hidden />
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {antiBanId !== null && (
        <AntiBanSheet
          item={pacingItems.find((i) => i.channel_session.id === antiBanId) ?? null}
          canWrite
          onClose={() => setAntiBanId(null)}
        />
      )}

      {groupsId !== null && <GroupsSheet channelId={groupsId} onClose={() => setGroupsId(null)} />}

      {toDelete && (
        <DeleteChannelDialog
          canal={toDelete}
          onCancel={() => setToDelete(null)}
          onDeleted={handleDeleted}
        />
      )}

      {qr && (
        <QrDialog
          sessionId={qr.sessionId}
          title={qr.title}
          wahaConfigured={wahaConfigured}
          onClose={() => setQr(null)}
          onConnected={handleConnected}
          onForcePair={forcePair}
        />
      )}
    </div>
  );
}

export function impactMessages(
  impact: ChannelDeletionImpact,
  t: (textLocal6: string) => string = (textLocal7) => textLocal7,
): string[] {
  if (impact.outcome === "delete") {
    return [t("This number has no conversations, messages, or settings linked to it.")];
  }

  const inInbox = enumerate(
    [
      count(impact.history.conversations, "conversa", "conversas", t),
      count(impact.history.messages, "mensagem", "mensagens", t),
      count(impact.history.voice_calls, "voice call", "voice calls", t),
    ],
    t,
  );
  const withoutNumber = enumerate(
    [
      count(impact.history.agent_versions, "agent version", "agent versions", t),
      count(impact.configuration.ai_routers, "AI router", "AI routers", t),
      count(
        impact.configuration.channel_knobs,
        "send protection setting",
        "send protection settings",
        t,
      ),
    ],
    t,
  );

  const phrasesLocal: string[] = [];
  if (inInbox) phrasesLocal.push(`${t("Stays in the inbox:")} ${inInbox}.`);
  if (withoutNumber)
    phrasesLocal.push(`${t("Stays saved, but without a number — stops responding:")} ${withoutNumber}.`);
  if (phrasesLocal.length === 0) {
    phrasesLocal.push(
      t("This channel has internal records, so it's archived instead of deleted."),
    );
  }
  return phrasesLocal;
}

function DeleteChannelDialog({
  canal: channelLocal,
  onCancel,
  onDeleted,
}: {
  canal: ChannelSession;
  onCancel: () => void;
  onDeleted: () => void;
}) {
  const t = useT();
  const [deleting, setDeleting] = useState(false);
  const {
    data: impact,
    isPending,
    isError,
  } = useQuery({
    queryKey: ["channel-deletion-impact", channelLocal.id],
    queryFn: async () => {
      const res = await apiClient.get<{ data: { deletion_impact?: ChannelDeletionImpact } }>(
        `/api/v1/channel-sessions/${channelLocal.id}?impact=1`,
      );
      return res.data.deletion_impact ?? null;
    },
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });

  const deleteLocal = async () => {
    setDeleting(true);
    try {
      const res = await apiClient.delete<{
        data: { id: string; archived: boolean; impact: ChannelDeletionImpact };
      }>(`/api/v1/channel-sessions/${channelLocal.id}`);
      const conversationsLocal = res.data.impact.history.conversations;
      toast.success(
        !res.data.archived
          ? t("Channel deleted.")
          : conversationsLocal > 0
            ? `${t("Channel removed.")} ${count(conversationsLocal, "conversation continues", "conversations continue", t)} ${t("in the inbox.")}`
            : t("Channel removed. What was linked to it stays saved."),
      );
      onDeleted();
    } catch (err) {
      toast.error(errMsg(err, "Couldn't delete the channel.", t));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !deleting && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("Delete")} {channelLabel(channelLocal, t)}?
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">
              <p>{t("The number will be disconnected from WhatsApp and removed from this list.")}</p>
              {isPending ? (
                <p>{t("Checking what's linked to this number…")}</p>
              ) : isError || !impact ? (
                <p>
                  {t(
                    "Couldn't check what's linked to this number. Deletion is still possible — the server decides whether to delete or archive, and it preserves the history when there is one.",
                  )}
                </p>
              ) : (
                <ul className="list-disc space-y-1 pl-5">
                  {impactMessages(impact, t).map((phrase) => (
                    <li key={phrase}>{phrase}</li>
                  ))}
                </ul>
              )}
              <p>{t("To use this number again, you'll need to connect it once more.")}</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" disabled={deleting} onClick={onCancel}>
            {t("Cancel")}
          </Button>
          <Button variant="destructive" disabled={deleting || isPending} onClick={deleteLocal}>
            {deleting ? (
              <CircleNotch size={14} className="animate-spin" aria-hidden />
            ) : (
              <Trash size={14} aria-hidden />
            )}
            {t("Delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function QrDialog({
  sessionId,
  title,
  wahaConfigured,
  onClose,
  onConnected,
  onForcePair,
}: {
  sessionId: string;
  title: string;
  wahaConfigured: boolean;
  onClose: () => void;
  onConnected: () => void;
  onForcePair: (sessionId: string) => Promise<void>;
}) {
  const t = useT();
  const [status, setStatus] = useState<string>("STARTING");
  const [tick, setTick] = useState(0);
  const [pairing, setPairing] = useState(false);
  const done = useRef(false);

  useEffect(() => {
    if (!wahaConfigured) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await apiClient.get<{ data: { status: string } }>(
          `/api/v1/channel-sessions/${sessionId}`,
        );
        if (cancelled) return;
        const s = res.data.status;
        setStatus(s);
        if (s === "WORKING" && !done.current) {
          done.current = true;
          onConnected();
        }
      } catch {
        // erro transitório de rede — o próximo tick tenta de novo
      }
    };
    void poll();
    const iv = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void poll();
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [sessionId, wahaConfigured, onConnected]);

  useEffect(() => {
    if (status !== "SCAN_QR_CODE") return;
    const iv = setInterval(() => setTick((v) => v + 1), 15_000);
    return () => clearInterval(iv);
  }, [status]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t(
              "Choose QR Code or pairing code and confirm in WhatsApp on your phone.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-[16rem] flex-col items-center justify-center gap-3 py-2">
          {status === "SCAN_QR_CODE" ? (
            <PairingOptions key={sessionId} sessionId={sessionId} qr={
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/v1/channel-sessions/${sessionId}/qr?t=${tick}`}
              alt={t("QR code to connect WhatsApp")}
              className="h-64 w-64 rounded-md border bg-white p-2"
            />
            } />
          ) : status === "WORKING" ? (
            <div className="flex flex-col items-center gap-2 text-sm font-medium text-success-fg">
              <CheckCircle size={28} weight="fill" aria-hidden />
              {t("Connected!")}
            </div>
          ) : status === "FAILED" || status === "STOPPED" ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-error-fg">
                {t(
                  "This number was unlinked from WhatsApp. To use it again you'll need to pair it once more.",
                )}
              </p>
              <Button
                size="sm"
                disabled={pairing}
                onClick={async () => {
                  setPairing(true);
                  try {
                    await onForcePair(sessionId);
                    setStatus("STARTING");
                  } catch (err) {
                    toast.error(errMsg(err, "Couldn't generate a new QR code.", t));
                  } finally {
                    setPairing(false);
                  }
                }}
              >
                {pairing ? (
                  <CircleNotch size={14} className="animate-spin" aria-hidden />
                ) : (
                  <ArrowsClockwise size={14} aria-hidden />
                )}
                {t("Generate new QR")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
              <CircleNotch size={28} className="animate-spin" aria-hidden />
              {t("Preparing the code…")}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
