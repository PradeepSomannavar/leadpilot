"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

interface Archive {
  guardar_historico: boolean;
  aplicado?: boolean;
}

export function ChannelKnowledgeCollection({ channelId }: { channelId: string }) {
  const t = useT();
  const id = useId();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const query = useQuery({
    queryKey: ["channel-acervo", channelId],
    queryFn: () => apiClient.get<{ data: Archive }>(`/api/v1/channel-sessions/${channelId}/archive`),
    refetchOnWindowFocus: false,
  });
  const enabled = query.data?.data.guardar_historico ?? false;

  async function switchLocal(value: boolean) {
    setBusy(true);
    setError(false);
    try {
      const res = await apiClient.patch<{ data: Archive }>(`/api/v1/channel-sessions/${channelId}/archive`, { guardar_historico: value });
      qc.setQueryData(["channel-acervo", channelId], { data: { guardar_historico: value } });
      toast.success(res.data.aplicado === false
        ? t("Option saved; it applies on the number's next reconnection.")
        : t("History option saved."));
    } catch {
      setError(true);
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Switch id={id} checked={enabled} disabled={busy || query.isFetching || query.isError} onCheckedChange={(v) => void switchLocal(v)} />
        <Label htmlFor={id} className="cursor-pointer text-xs font-normal">
          {t("Keep history from before linking")}
        </Label>
      </div>
      {query.isError ? (
        <p role="alert" className="text-[11px] text-destructive">{t("We couldn't read this option.")}</p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {enabled
            ? t("Archive on: the channel server keeps this number's conversations. On a number that was already paired, it keeps them from now on; earlier history (about 1 year) only arrives on a new link. It takes up disk space there and isn't deleted when the CRM anonymizes a contact.")
            : t("Archive off: only new messages come in, as always.")}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">{t("Turning it on or off restarts the connection for a few seconds. Turning it off on an already paired number may delete what the channel has already kept.")}</p>
      {error && (
        <p role="alert" className="text-[11px] text-destructive">
          {t("We couldn't save this option.")}
        </p>
      )}
    </div>
  );
}
