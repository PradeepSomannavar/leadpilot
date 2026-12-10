"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";


const ROUTE = "/api/v1/channels/bot";

interface State {
  label: string;
  connected: boolean;
  channel_session_id: string | null;
  bot_id: string | null;
  display_name: string | null;
  status: string | null;
  has_token: boolean;
  webhook_url: string | null;
}

export function BotChannelClient() {
  const t = useT();
  const qc = useQueryClient();
  const { data: estado = null } = useQuery({
    queryKey: ["canal-bot"],
    queryFn: async () => (await apiClient.get<{ data: State }>(ROUTE)).data,
  });
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState<"conectar" | "desconectar" | null>(null);

  const load = () => qc.invalidateQueries({ queryKey: ["canal-bot"] });
  const connectedLocal = estado?.connected ?? false;

  const connect = async () => {
    setBusy("conectar");
    try {
      await apiClient.post(ROUTE, { token });
      setToken("");
      toast.success(t("Bot connected. Private conversations with it arrive in the Inbox."));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't connect."));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!estado?.channel_session_id) return;
    setBusy("desconectar");
    try {
      await apiClient.delete(`/api/v1/channel-sessions/${estado.channel_session_id}`);
      toast.success(t("Bot disconnected."));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("We couldn't disconnect."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="canal-bot">
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">
              {t("Connect a bot")} {estado?.label ? `(${estado.label})` : ""}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "Create the bot with @BotFather and paste here the token it shows. Private conversations with the bot arrive in the Inbox, and replies go out through the same bot. Groups and campaigns don't go through it.",
              )}
            </p>
          </div>
          {connectedLocal ? (
            <Badge variant="secondary">{t("Connected")}</Badge>
          ) : (
            <Badge variant="outline">{t("Not connected")}</Badge>
          )}
        </div>

        {connectedLocal && (
          <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/40 p-3 text-sm">
            <div>
              <p className="font-medium" data-testid="canal-bot-nome">
                {estado?.display_name ?? "—"}
              </p>
              <p className="text-xs text-muted-foreground">{estado?.status ?? "—"}</p>
            </div>
            <Button variant="outline" size="sm" onClick={disconnect} disabled={busy !== null}>
              {busy === "desconectar" ? t("Disconnecting…") : t("Disconnect")}
            </Button>
          </div>
        )}

        {estado?.channel_session_id && connectedLocal && <ChannelAiAccess channelId={estado.channel_session_id} phoneTesting={false} />}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="canal-bot-token">{t("Bot token")}</Label>
          <Input
            id="canal-bot-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={estado?.has_token ? t("saved — fill in to replace it") : "123456789:AA…"}
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            {t("Saved encrypted. Once saved it isn't shown again — to change it, paste the new one.")}
          </p>
        </div>

        <div>
          <Button onClick={connect} disabled={busy !== null || token.trim().length < 20}>
            {busy === "conectar" ? t("Verifying…") : connectedLocal ? t("Reconnect") : t("Connect")}
          </Button>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {t("The token is tested against the service before being saved, and message delivery is registered in the same step.")}
          </p>
        </div>
      </Card>
    </div>
  );
}
