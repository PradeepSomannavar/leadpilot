"use client";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

interface Group {
  chatId: string;
  subject: string | null;
  enabled: boolean;
  enabledAt: string | null;
  presente: boolean;
  iaResponde?: boolean;
}

const NOTICE_OF_VOLUME =
  "From now on, this number's WhatsApp will send messages from every group to the system. Only enabled groups appear in the chat; the others are discarded.";

const NOTICE_OF_DISABLE_ALL =
  "All enabled groups for this number will stop appearing in the chat, and the number will stop receiving group messages.";

const NOTICE_OF_FAMILY_ON_ENABLE_ALL =
  "Personal and family groups in this list will also appear in the chat. Use the search to select only client groups before confirming.";

async function executePutInBatch(
  channelId: string,
  targets: Group[],
  enabled: boolean,
  onProgress: (current: number, total: number) => void,
): Promise<{ concluidos: number; falhou: Group | null }> {
  let completed = 0;
  for (const g of targets) {
    onProgress(completed + 1, targets.length);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, enabled }),
    });
    if (!res.ok) return { concluidos: completed, falhou: g };
    completed++;
  }
  return { concluidos: completed, falhou: null };
}

function normalizeSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

export function GroupsSheet({
  channelId,
  onClose,
}: {
  channelId: string;
  onClose: () => void;
}) {
  const t = useT();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Group | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [confirmDisableAll, setConfirmDisableAll] = useState(false);
  const [confirmEnableAll, setConfirmEnableAll] = useState<{
    alvos: Group[];
    mostrarAvisoDeVolume: boolean;
  } | null>(null);
  const [progress, setProgress] = useState<{
    atual: number;
    total: number;
    acao: "ligar" | "desligar";
  } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`);
    const j = (await res.json().catch(() => null)) as { data?: Group[] } | null;
    if (!res.ok || !j?.data) {
      setError(
        res.status === 502
          ? t("This number's WhatsApp didn't respond. Check that it's connected and try again.")
          : t("I couldn't read this number's groups."),
      );
      return;
    }
    setGroups(j.data);
  }, [channelId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(g: Group, enabled: boolean) {
    setSaving(g.chatId);
    setError(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, enabled }),
    });
    setSaving(null);
    if (!res.ok) {
      setError(
        res.status === 502
          ? t("WhatsApp didn't confirm the change. Nothing was changed; try again.")
          : t("Couldn't save."),
      );
      return;
    }
    setGroups((currentLocal) => currentLocal?.map((x) => (x.chatId === g.chatId ? { ...x, enabled } : x)) ?? null);
  }

  function toggle(g: Group, enabled: boolean) {
    const noneEnabled = !(groups ?? []).some((x) => x.enabled);
    if (enabled && noneEnabled) {
      setPending(g);
      return;
    }
    void save(g, enabled);
  }

  async function toggleAi(g: Group, aiResponds: boolean) {
    setSaving(g.chatId);
    setError(null);
    const res = await fetch(`/api/v1/channel-sessions/${channelId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_chat_id: g.chatId, subject: g.subject, ia_responde: aiResponds }),
    });
    setSaving(null);
    if (!res.ok) {
      setError(
        res.status === 502
          ? t("WhatsApp didn't confirm the change. Nothing was changed; try again.")
          : t("Couldn't save."),
      );
      return;
    }
    setGroups((currentLocal2) => currentLocal2?.map((x) => (x.chatId === g.chatId ? { ...x, iaResponde: aiResponds } : x)) ?? null);
  }

  async function disableAll() {
    const targetsLocal = (groups ?? []).filter((g) => g.enabled);
    setConfirmDisableAll(false);
    setError(null);
    setProgress({ atual: 0, total: targetsLocal.length, acao: "desligar" });
    let messageOfFailure: string | null = null;
    try {
      const { concluidos: completedLocal, falhou: failed } = await executePutInBatch(channelId, targetsLocal, false, (currentLocal3, total) =>
        setProgress({ atual: currentLocal3, total, acao: "desligar" }),
      );
      if (failed) {
        const label = failed.subject ?? t("Unnamed group");
        messageOfFailure = `${t("Could not turn off all groups.")} ${t("Failed at")} "${label}" ${t("after turning off")} ${completedLocal}.`;
      }
    } finally {
      setProgress(null);
      await load();
      if (messageOfFailure) setError(messageOfFailure);
    }
  }

  async function enableAll(targetsLocal2: Group[]) {
    setConfirmEnableAll(null);
    setError(null);
    setProgress({ atual: 0, total: targetsLocal2.length, acao: "ligar" });
    let messageOfFailureLocal: string | null = null;
    try {
      const { concluidos: completedLocal2, falhou: failedLocal } = await executePutInBatch(channelId, targetsLocal2, true, (currentLocal4, total) =>
        setProgress({ atual: currentLocal4, total, acao: "ligar" }),
      );
      if (failedLocal) {
        const labelLocal = failedLocal.subject ?? t("Unnamed group");
        messageOfFailureLocal = `${t("Could not turn on all groups.")} ${t("Failed at")} "${labelLocal}" ${t("after turning on")} ${completedLocal2}.`;
      }
    } finally {
      setProgress(null);
      await load();
      if (messageOfFailureLocal) setError(messageOfFailureLocal);
    }
  }

  const enabledItems = (groups ?? []).filter((g) => g.enabled).length;
  const total = groups?.length ?? 0;

  const filtered = useMemo(() => {
    const targetLocal = normalizeSearch(search);
    return (groups ?? []).filter((g) =>
      normalizeSearch(g.subject ?? t("Unnamed group")).includes(targetLocal),
    );
  }, [groups, search, t]);

  const targetsToEnable = useMemo(() => filtered.filter((g) => !g.enabled), [filtered]);

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="flex h-full w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{t("Groups")}</SheetTitle>
          <SheetDescription>
            {t(
              "Enabled groups appear in the chat for agents to reply. The AI only replies in a group when you turn on each group's key.",
            )}
          </SheetDescription>
        </SheetHeader>

        <div className="flex flex-col gap-2 pb-2 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()}>
              {t("Refresh list")}
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {targetsToEnable.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={progress !== null}
                  onClick={() =>
                    setConfirmEnableAll({ alvos: targetsToEnable, mostrarAvisoDeVolume: enabledItems === 0 })
                  }
                >
                  {search === "" ? (
                    t("Turn on all")
                  ) : (
                    <>
                      {t("Turn on the")} {targetsToEnable.length} {t("in the filter")}
                    </>
                  )}
                </Button>
              )}
              {enabledItems >= 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={progress !== null}
                  onClick={() => setConfirmDisableAll(true)}
                >
                  {t("Turn off all")}
                </Button>
              )}
            </div>
          </div>

          {groups && (
            <p className="text-sm text-muted-foreground">
              {enabledItems} {t("of")} {total} {t("enabled")}
            </p>
          )}

          {progress && (
            <p className="text-xs text-muted-foreground" role="status">
              {progress.acao === "ligar" ? t("Turning on") : t("Turning off")} {progress.atual}{" "}
              {t("of")} {progress.total}
            </p>
          )}

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          {pending && (
            <div role="alertdialog" className="rounded-md border p-3 text-sm">
              <p>{t(NOTICE_OF_VOLUME)}</p>
              <div className="mt-2 flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    const g = pending;
                    setPending(null);
                    void save(g, true);
                  }}
                >
                  {t("Turn on anyway")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setPending(null)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}

          {confirmDisableAll && (
            <div role="alertdialog" className="rounded-md border p-3 text-sm">
              <p>{t(NOTICE_OF_DISABLE_ALL)}</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => void disableAll()}>
                  {t("Turn off all anyway")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmDisableAll(false)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}

          {confirmEnableAll && (
            <div role="alertdialog" className="rounded-md border p-3 text-sm">
              <p>
                {confirmEnableAll.alvos.length} {t("groups will turn on and appear in the chat.")}
              </p>
              <p>{t(NOTICE_OF_FAMILY_ON_ENABLE_ALL)}</p>
              {confirmEnableAll.mostrarAvisoDeVolume && <p>{t(NOTICE_OF_VOLUME)}</p>}
              <div className="mt-2 flex gap-2">
                <Button size="sm" onClick={() => void enableAll(confirmEnableAll.alvos)}>
                  {t("Turn on all anyway")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmEnableAll(null)}>
                  {t("Cancel")}
                </Button>
              </div>
            </div>
          )}

          {groups && groups.length > 0 && (
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Search group")}
              aria-label={t("Search group")}
            />
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="space-y-2">
            {filtered.map((g) => (
              <li key={g.chatId} className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-sm">{g.subject ?? t("Unnamed group")}</span>
                    {!g.presente && (
                      <p className="text-xs text-muted-foreground">
                        {t("The number left this group. Turn off the toggle if you don't need it anymore.")}
                      </p>
                    )}
                  </div>
                  <Switch
                    aria-label={g.subject ?? t("Unnamed group")}
                    checked={g.enabled}
                    disabled={saving === g.chatId || progress !== null}
                    onCheckedChange={(v) => toggle(g, v)}
                  />
                </div>
                {g.enabled && (
                  <div className="flex items-center gap-2 pl-1">
                    <Switch
                      aria-label={t("Allow the AI to reply in this group")}
                      checked={g.iaResponde === true}
                      disabled={saving === g.chatId || progress !== null}
                      onCheckedChange={(v) => void toggleAi(g, v)}
                    />
                    <span className="text-xs text-muted-foreground">
                      {t("Allow the AI to reply in this group")}
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {groups?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t("This number isn't in any group.")}
            </p>
          )}
          {groups && groups.length > 0 && filtered.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("No group found")}</p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
