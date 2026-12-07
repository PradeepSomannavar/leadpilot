"use client";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { ApiError } from "@/lib/api/types";

import { ArrowsClockwise, Warning } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import {
  capabilitiesOf,
  DEFAULT_CHANNEL_PROVIDER,
  carriesMessages,
  type ChannelProvider,
} from "@/lib/channels/capabilities";
import { channelLabel, useChannelSessions } from "@/hooks/channels/useChannelSessions";
import { useSyncPhoneContacts, type AddressBookSummary } from "@/hooks/contacts/useSyncPhoneContacts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function SyncPhoneContactsDialog({ open, onOpenChange }: Props) {
  const t = useT();
  const channels = useChannelSessions({ enabled: open });
  const sync = useSyncPhoneContacts();
  const [chosen, setChosen] = useState<string | null>(null);
  const [summary, setSummary] = useState<AddressBookSummary | null>(null);
  const [resumption, setResumption] = useState(0);
  const [failure, setFailure] = useState<{ mensagem: string; acervo: boolean } | null>(null);

  const connectedItems = (channels.data ?? []).filter(
    (c) =>
      carriesMessages(c.provider) &&
      capabilitiesOf((c.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider).phonebook &&
      c.status === "WORKING",
  );
  const number = chosen ?? connectedItems[0]?.id ?? null;

  function reset() {
    setChosen(null);
    setSummary(null);
    setResumption(0);
    setFailure(null);
  }

  async function syncNow() {
    if (!number || sync.isPending) return;
    try {
      const r = await sync.mutateAsync({ channelSessionId: number, offset: resumption });
      setFailure(null);
      setSummary(r);
      setResumption(r.proximo_offset ?? 0);
      if (r.importados > 0) toast.success(`${r.importados} ${t("contact(s) synced")}`);
      if (r.ja_existentes > 0) toast.info(`${r.ja_existentes} ${t("contact(s) already existing — nothing duplicated")}`);
      if (r.erros > 0) toast.warning(`${r.erros} ${t("contact(s) with a save error")}`);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? t(err.message)
          : t("We couldn't read the phone's contacts.");
      setFailure({ mensagem: msg, acervo: err instanceof ApiError && err.code === "channel_acervo_desligado" });
      toast.error(msg);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    await syncNow();
  }

  const continueLocal = summary?.truncado === true && summary.proximo_offset !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Sync phone contacts")}</DialogTitle>
          <DialogDescription>
            {t(
              "Imports into the CRM the contacts saved on the connected device. Numbers already in the CRM don't become duplicates. If the device has more contacts than the cap for one sync, click again to continue where it left off.",
            )}
          </DialogDescription>
        </DialogHeader>

        {failure && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-error-fg/30 bg-error-bg p-3 text-sm"
          >
            <Warning size={18} weight="duotone" aria-hidden className="mt-0.5 shrink-0 text-error-fg" />
            <div className="space-y-1">
              <p>{failure.mensagem}</p>
              {failure.acervo && (
                <Link href="/app/connections" className="underline">
                  {t("Open Connections")}
                </Link>
              )}
            </div>
          </div>
        )}

        {!summary && (
          <form onSubmit={onSubmit} className="space-y-4">
            {channels.isLoading ? (
              <Skeleton className="h-9 w-full" />
            ) : channels.isError ? (
              <p className="text-sm text-error-fg">{t("We couldn't load your connected numbers.")}</p>
            ) : connectedItems.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("No connected number. Connect a number in Connections to sync contacts.")}
              </p>
            ) : (
              <>
                {connectedItems.length > 1 && (
                  <Select
                    value={number ?? undefined}
                    onValueChange={(v) => {
                      setChosen(v);
                      setResumption(0);
                      setFailure(null);
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder={t("Choose the number")} />
                    </SelectTrigger>
                    <SelectContent>
                      {connectedItems.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {channelLabel(c, t)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {connectedItems.length === 1 && (
                  <p className="text-sm text-muted-foreground">
                    {t("Number")} {channelLabel(connectedItems[0]!, t)}
                  </p>
                )}
              </>
            )}
            <div
              role="note"
              className="flex items-start gap-2 rounded-md border border-warning-fg/30 bg-warning-bg p-3 text-sm"
            >
              <Warning size={18} weight="duotone" aria-hidden className="mt-0.5 shrink-0 text-warning-fg" />
              <p>
                {t(
                  "This brings in all contacts saved on the phone, including personal ones. Only send campaigns to people who agreed to receive them.",
                )}
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={sync.isPending}>
                {t("Cancel")}
              </Button>
              <Button type="submit" disabled={!number || sync.isPending || channels.isLoading}>
                <ArrowsClockwise size={16} weight="bold" aria-hidden />
                <span>{sync.isPending ? t("Syncing…") : t("Sync")}</span>
              </Button>
            </DialogFooter>
          </form>
        )}

        {summary && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="rounded-md bg-surface px-2 py-1">
                {summary.lidos} {t("read from the device")}
              </span>
              <span className="rounded-md px-2 py-1 font-medium">
                {summary.importados} {t("imported")}
              </span>
              {summary.ja_existentes > 0 && (
                <span className="rounded-md bg-surface px-2 py-1">
                  {summary.ja_existentes} {t("already existing")}
                </span>
              )}
              {summary.ignorados > 0 && (
                <span className="rounded-md bg-surface px-2 py-1">
                  {summary.ignorados} {t("skipped")}
                </span>
              )}
              {summary.erros > 0 && (
                <span className="rounded-md px-2 py-1 font-medium">{summary.erros} {t("with error")}</span>
              )}
            </div>
            {summary.truncado && (
              <p className="text-sm text-muted-foreground">
                {t(
                  "The sync hit the cap for one pass. Click Continue where it left off to resume from the next contact — what's already in won't be duplicated.",
                )}
              </p>
            )}
            <DialogFooter>
              {continueLocal ? (
                <>
                  <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                    {t("Finish")}
                  </Button>
                  <Button type="button" onClick={syncNow} disabled={sync.isPending}>
                    <ArrowsClockwise size={16} weight="bold" aria-hidden />
                    <span>
                      {sync.isPending ? t("Syncing…") : t("Continue where it left off")}
                    </span>
                  </Button>
                </>
              ) : (
                <>
                  <Button type="button" variant="ghost" onClick={reset}>
                    {t("Sync again")}
                  </Button>
                  <Button type="button" onClick={() => onOpenChange(false)}>
                    {t("Finish")}
                  </Button>
                </>
              )}
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
