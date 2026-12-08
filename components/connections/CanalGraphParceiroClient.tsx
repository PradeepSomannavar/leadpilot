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
import { copyToClipboard } from "@/lib/clipboard";
import { channelName } from "@/lib/channels/estado";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";


const ROUTE = "/api/v1/channels/graph-partner";

interface State {
  label: string;
  connected: boolean;
  channel_session_id: string | null;
  has_token: boolean;
  has_signing_secret: boolean;
  phone_number_id: string | null;
  waba_id: string | null;
  display_name: string | null;
  phone_number: string | null;
  status: string | null;
  webhook_url: string | null;
}

function ToPaste({ rotulo: labelLocal, valor: valueLocal }: { rotulo: string; valor: string }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {labelLocal}
      </span>
      <div className="flex items-center gap-2">
        <code className="flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1.5 text-xs">{valueLocal}</code>
        <Button
          size="sm"
          variant="outline"
          onClick={async () => {
            await copyToClipboard(valueLocal);
            toast.success(t("Copied."));
          }}
        >
          {t("Copy")}
        </Button>
      </div>
    </div>
  );
}

export function PartnerGraphChannelClient() {
  const t = useT();
  const qc = useQueryClient();
  const { data: state = null } = useQuery({
    queryKey: ["canal-graph-parceiro"],
    queryFn: async () => (await apiClient.get<{ data: State }>(ROUTE)).data,
  });
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState<"token" | "segredo" | null>(null);

  const load = () => qc.invalidateQueries({ queryKey: ["canal-graph-parceiro"] });

  const connect = async () => {
    setSaving("token");
    try {
      await apiClient.post(ROUTE, { token });
      setToken("");
      toast.success(t("Channel connected."));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't connect."));
    } finally {
      setSaving(null);
    }
  };

  const saveSecret = async () => {
    setSaving("segredo");
    try {
      await apiClient.patch(ROUTE, { signing_secret: secret });
      setSecret("");
      toast.success(t("Secret saved. The channel will now receive messages."));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't save the secret."));
    } finally {
      setSaving(null);
    }
  };

  const labelLocal2 = state?.label ?? t("partner provider");
  const connectedLocal = state?.connected ?? false;

  return (
    <div className="flex flex-col gap-4" data-testid="canal-graph-parceiro">
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">
              {t("Connect via")} {labelLocal2}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "An official number (WhatsApp Business) through a partner approved by Meta. You just paste the token: the number and account are discovered automatically.",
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
          <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
            <p className="font-medium">{channelName(state ?? {}, t)}</p>
            <p className="text-xs text-muted-foreground">
              {state?.phone_number ?? t("no number provided")} · {state?.status ?? "—"}
            </p>
          </div>
        )}

        {state?.channel_session_id && <ChannelAiAccess channelId={state.channel_session_id} />}

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="graph-parceiro-token">{t("Access token")}</Label>
          <Input
            id="graph-parceiro-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={state?.has_token ? t("saved — fill in to replace it") : "sk_live_…"}
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Saved encrypted. Once saved it isn't shown again — to change it, paste the new one.",
            )}
          </p>
        </div>

        <div>
          <Button onClick={connect} disabled={saving !== null || token.trim().length < 20}>
            {saving === "token" ? t("Verifying…") : connectedLocal ? t("Reconnect") : t("Connect")}
          </Button>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {t("The credential is tested against the provider before it's saved.")}
          </p>
        </div>
      </Card>

      {connectedLocal && state?.webhook_url && (
        <Card
          className={
            state.has_signing_secret
              ? "flex flex-col gap-4 p-4"
              : "flex flex-col gap-4 border-warning/40 bg-warning-bg p-4"
          }
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold">{t("Receive replies")}</h3>
              <p className="text-xs text-muted-foreground">
                {t(
                  "In the provider's dashboard, paste the URL below into the number's webhook and turn on the signature. Then paste here the secret the dashboard shows. Without the secret the CRM sends, but rejects everything that comes in — the client's reply never gets through.",
                )}
              </p>
            </div>
            {state.has_signing_secret ? (
              <Badge variant="secondary">{t("Receiving")}</Badge>
            ) : (
              <Badge variant="outline">{t("Not receiving")}</Badge>
            )}
          </div>

          <ToPaste rotulo={t("Webhook URL")} valor={state.webhook_url} />

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="graph-parceiro-segredo">{t("Signing secret")}</Label>
            <Input
              id="graph-parceiro-segredo"
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={state.has_signing_secret ? t("saved — fill in to replace it") : "whsec_…"}
              autoComplete="off"
            />
          </div>
          <div>
            <Button
              variant="outline"
              onClick={saveSecret}
              disabled={saving !== null || !secret.trim().startsWith("whsec_")}
            >
              {saving === "segredo" ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
