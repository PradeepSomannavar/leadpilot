"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { instantFor } from "@/lib/calendar/time-zone";
import { channelName } from "@/lib/channels/estado";
import { useT } from "@/hooks/i18n/useT";
import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";

type ChannelOfList = { id: string; display_name?: string | null; phone_number?: string | null };

type CalendarVisible = {
  id: string;
  channel_session_id: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
};

const ALL = "todos";

export function wallTimeToInstant(valueLocal: string, timezone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(valueLocal);
  if (!m) return null;
  return instantFor(
    { ano: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]), hora: Number(m[4]), minuto: Number(m[5]) },
    timezone,
  ).toISOString();
}

export function PauseSchedule({ canais: channels }: { canais: ChannelOfList[] }) {
  const t = useT();
  const tag = useLanguageTag();
  const qc = useQueryClient();
  const [openLocal, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [scope, setScope] = useState<string>(ALL);
  const [saving, setSaving] = useState(false);
  const [canceling, setCanceling] = useState<string | null>(null);

  const windows = useQuery({
    queryKey: ["channel-schedules"],
    enabled: openLocal,
    queryFn: () =>
      apiClient
        .get<{ data: { fuso: string; agendas: CalendarVisible[] } }>("/api/v1/channel-schedules")
        .then((r) => r.data),
  });

  const timezoneLocal = windows.data?.fuso;
  const calendars = windows.data?.agendas ?? [];
  const liveItems = calendars.filter((a) => a.status === "scheduled" || a.status === "running");
  const when = new Intl.DateTimeFormat(tag, { dateStyle: "short", timeStyle: "short", timeZone: timezoneLocal });
  const targetOf = (a: CalendarVisible): string => {
    if (a.channel_session_id === null) return t("For all connections");
    const channel = channels.find((c) => c.id === a.channel_session_id);
    return channel ? channelName(channel, t) : t("Unnamed number");
  };

  async function schedule(): Promise<void> {
    if (!timezoneLocal) {
      toast.error(
        t("Without the organization's timezone there is no scheduling: the window would be saved at the wrong time."),
      );
      return;
    }
    const starts_at = wallTimeToInstant(start, timezoneLocal);
    const ends_at = wallTimeToInstant(end, timezoneLocal);
    if (!starts_at || !ends_at) {
      toast.error(t("Enter both times of the window."));
      return;
    }
    if (Date.parse(ends_at) <= Date.parse(starts_at)) {
      toast.error(t("The end must come after the start."));
      return;
    }
    setSaving(true);
    try {
      await apiClient.post("/api/v1/channel-schedules", {
        starts_at,
        ends_at,
        channel_session_id: scope === ALL ? null : scope,
      });
      toast.success(t("Window scheduled: the pause and the resume happen on their own."));
      setOpen(false);
      setStart("");
      setEnd("");
      setScope(ALL);
      await qc.invalidateQueries({ queryKey: ["channel-schedules"] });
    } catch (err) {
      toast.error(err instanceof ApiError ? t(err.message) : t("Could not schedule the window."));
    } finally {
      setSaving(false);
    }
  }

  async function cancel(id: string): Promise<void> {
    setCanceling(id);
    try {
      await apiClient.delete(`/api/v1/channel-schedules/${id}`);
      toast.success(t("Window cancelled. Whatever it already paused stays paused."));
      await qc.invalidateQueries({ queryKey: ["channel-schedules"] });
    } catch (err) {
      toast.error(err instanceof ApiError ? t(err.message) : t("Could not cancel the window."));
    } finally {
      setCanceling(null);
    }
  }

  return (
    <Dialog open={openLocal} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          {t("Schedule pause")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Maintenance window")}</DialogTitle>
          <DialogDescription>
            {t(
              "The pause and the resume happen on their own at the marked time. Any message that arrives during the pause is stored and comes back when it resumes.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="agenda-inicio">{t("Pause starts (local time)")}</Label>
            <Input
              id="agenda-inicio"
              type="datetime-local"
              value={start}
              disabled={!timezoneLocal}
              onChange={(e) => setStart(e.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="agenda-fim">{t("Pause ends (local time)")}</Label>
            <Input
              id="agenda-fim"
              type="datetime-local"
              value={end}
              disabled={!timezoneLocal}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {t("Organization timezone")}: {timezoneLocal ?? "…"}
          </p>
          {windows.isError && (
            <p className="text-xs text-error-fg" role="alert">
              {t(
                "Without the organization's timezone there is no scheduling: the window would be saved at the wrong time.",
              )}
            </p>
          )}
          <div className="grid gap-1.5">
            <Label>{t("Scope")}</Label>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t("For all connections")}</SelectItem>
                {channels.map((channelLocal) => (
                  <SelectItem key={channelLocal.id} value={channelLocal.id}>
                    {channelName(channelLocal, t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {liveItems.length > 0 && (
          <div className="grid gap-2">
            <p className="text-sm font-medium">{t("Scheduled windows")}</p>
            <ul className="grid gap-1.5">
              {liveItems.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-2 text-sm">
                  <span>
                    {when.format(new Date(a.starts_at))} — {when.format(new Date(a.ends_at))} · {targetOf(a)}
                    {a.status === "running" ? ` · ${t("In progress")}` : ""}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={canceling === a.id}
                    onClick={() => cancel(a.id)}
                  >
                    {t("Cancel window")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("Close")}
          </Button>
          <Button onClick={schedule} disabled={saving || !timezoneLocal}>
            {saving ? t("Scheduling…") : t("Schedule")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
