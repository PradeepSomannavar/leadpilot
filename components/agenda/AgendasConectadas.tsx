"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { apiClient } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { useLanguageTag } from "@/hooks/i18n/useLocaleDeData";
import { showApiError } from "@/components/feedback/ApiErrorToast";
export interface CalendarCatalog {
  connections: Array<{
    id: string;
    account_email: string;
    status: string;
    last_sync_error: string | null;
    calendar_selection_revision: string;
  }>;
  calendars: Array<{
    id: string;
    connection_id: string;
    name: string;
    is_destination: boolean;
    counts_for_conflicts: boolean;
    can_read: boolean;
    can_write: boolean;
    available: boolean;
    access_role: string | null;
    allowed_conference_types?: string[] | null;
    last_sync_at: string | null;
    sync_error: string | null;
    reading: boolean;
    sync_coverage: { window_start: string; window_end: string } | null;
  }>;
}
export function ConnectedCalendars() {
  const t = useT();
  const locale = useLanguageTag();
  const query = useQuery({
    queryKey: ["agenda", "calendarios"],
    queryFn: async () =>
      (await apiClient.get<{ data: CalendarCatalog }>("/api/v1/agenda/google/calendarios")).data,
  });
  const [draft, setDraft] = useState<{
    sources: string[];
    destination: string;
    revisions: Array<{ connection_id: string; revision: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const data = query.data;
  const sources =
    draft?.sources ?? data?.calendars.filter((c) => c.counts_for_conflicts).map((c) => c.id) ?? [];
  const destination = draft?.destination ?? (data?.calendars.filter((c) => c.is_destination).length === 1 ? data.calendars.find((c) => c.is_destination)?.id : "") ?? "";
  const start = () =>
    draft ?? {
      sources,
      destination,
      revisions:
        data?.connections.map((c) => ({
          connection_id: c.id,
          revision: c.calendar_selection_revision,
        })) ?? [],
    };
  async function execute(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      setDraft(null);
      await query.refetch();
    } catch (e) {
      showApiError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-md border p-4" aria-label={t("Your Google calendars")}>
      <h2 className="font-medium">{t("Your Google calendars")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "Choose which calendars occupy your schedule and where to publish new appointments. Ones already published stay on the original calendar.",
        )}
      </p>
      {query.isLoading && <p>{t("Loading calendars…")}</p>}
      {query.isError && (
        <div role="alert">
          <p>{t("Couldn't load your calendars.")}</p>
          <Button onClick={() => void query.refetch()} variant="outline">
            {t("Try again")}
          </Button>
        </div>
      )}
      {data?.connections.length === 0 && (
        <Link className="text-sm underline" href="/app/agenda">
          {t("Connect your account from Calendar")}
        </Link>
      )}
      {data?.connections.map((connection) => (
        <div key={connection.id} className="space-y-2 border-t pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium break-all">{connection.account_email}</p>
            <Button
              variant="outline"
              onClick={() =>
                void execute(() =>
                  apiClient.post("/api/v1/agenda/google/calendarios/atualizar", {
                    connection_id: connection.id,
                  }),
                )
              }
              disabled={busy}
            >
              {t("Update list and sync")}
            </Button>
          </div>
          {connection.last_sync_error && (
            <p role="alert" className="text-sm text-destructive">
              {connection.last_sync_error}
            </p>
          )}
          {data.calendars
            .filter((c) => c.connection_id === connection.id)
            .map((calendar) => (
              <div key={calendar.id} className="space-y-1 rounded-md bg-muted/40 p-3">
                <p className="font-medium break-words">{calendar.name}</p>
                <p className="text-xs text-muted-foreground">{t(calendar.allowed_conference_types == null ? "Google Meet: refresh the list to check" : calendar.allowed_conference_types.includes("hangoutsMeet") ? "Allows creating Google Meet links" : "This calendar doesn't allow creating Google Meet")}</p>
                <div className="flex flex-wrap gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={sources.includes(calendar.id)}
                      disabled={busy || (!calendar.can_read && !sources.includes(calendar.id))}
                      onChange={(e) =>
                        setDraft({
                          ...start(),
                          sources: e.target.checked
                            ? [...sources, calendar.id]
                            : sources.filter((id) => id !== calendar.id),
                        })
                      }
                    />
                    {t("Counts as busy")}
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="calendar-destination"
                      checked={destination === calendar.id}
                      disabled={busy || !calendar.can_write}
                      onChange={() => setDraft({ ...start(), destination: calendar.id })}
                    />
                    {t("Destination for new appointments")}
                  </label>
                </div>
                {!calendar.can_write && (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      calendar.can_read
                        ? "Reading allowed. This calendar isn't available for publishing."
                        : "This permission doesn't provide the event reading access needed. Review access in Google.",
                    )}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {calendar.last_sync_at
                    ? `${t("Last sync")}: ${new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(calendar.last_sync_at))}`
                    : t("Not synced yet")}
                </p>
                {calendar.reading && (
                  <p className="text-xs">
                    {t("Reading in progress; coverage will be confirmed when it finishes.")}
                  </p>
                )}
                {calendar.sync_error && (
                  <p role="alert" className="text-sm text-destructive">
                    {calendar.sync_error}
                  </p>
                )}
              </div>
            ))}
        </div>
      ))}
      {!!data?.connections.length && (
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() =>
              void execute(() => apiClient.patch("/api/v1/agenda/google/calendarios", start()))
            }
            disabled={busy || !draft || !destination}
          >
            {t("Save calendars")}
          </Button>
          {draft && (
            <Button
              variant="ghost"
              onClick={() => {
                setDraft(null);
                void query.refetch();
              }}
              disabled={busy}
            >
              {t("Discard changes")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
