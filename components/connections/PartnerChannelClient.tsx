"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { copyToClipboard } from "@/lib/clipboard";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";
import { NumberDefect } from "./NumberIssue";
import { IntegrationTarget } from "./IntegrationInstructions";
import { RenameConnection } from "./RenameConnection";


interface State {
  channel_session_id?: string | null;
  label: string;
  connected: boolean;
  account_id: string | null;
  phone_number: string | null;
  display_name: string | null;
  status: string | null;
  status_reason?: string | null;
  has_api_key: boolean;
  webhook_url: string | null;
  endpoint: string | null;
  um_clique?: boolean;
  pela_instalacao?: boolean;
  webhook_automatico?: boolean;
}

interface Connected {
  webhook_url: string;
  webhook_secret: string | null;
  phone_number: string | null;
  quality_rating: string | null;
  webhook_automatico?: boolean;
}

const PARAMS_OF_RETURN = [
  "parceiro_estado",
  "parceiro_conta",
  "parceiro_perfil",
  "parceiro_erro",
] as const;

function ToPaste({ rotulo: labelLocal, valor: valueLocal }: { rotulo: string; valor: string }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {labelLocal}
      </span>
      <div className="flex items-center gap-2">
        <code className="flex-1 overflow-x-auto rounded-md bg-muted px-2 py-1.5 text-xs">
          {valueLocal}
        </code>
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

export function PartnerChannelClient() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const [estado, setState] = useState<State | null>(null);
  const [accountId, setAccountId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [recentlyConnected, setRecentlyConnected] = useState<Connected | null>(null);
  const [coexistence, setCoexistence] = useState(true);
  const [opening, setOpening] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [useKeyOwn, setUseKeyOwn] = useState(false);
  const returnHandled = useRef(false);

  const load = async () => {
    try {
      const r = await apiClient.get<{ data: State }>("/api/v1/channels/partner");
      setState(r.data);
      if (r.data.account_id) setAccountId(r.data.account_id);
    } catch {
      setState(null);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const stateOfReturn = params.get("parceiro_estado");
    if (!stateOfReturn || returnHandled.current) return;
    returnHandled.current = true;
    const body = {
      acao: "concluir",
      estado: stateOfReturn,
      account_id: params.get("parceiro_conta") ?? undefined,
      profile_id: params.get("parceiro_perfil") ?? undefined,
      erro: params.get("parceiro_erro") ?? undefined,
    };
    const clean = new URLSearchParams(params.toString());
    for (const p of PARAMS_OF_RETURN) clean.delete(p);
    router.replace(`?${clean.toString()}`, { scroll: false });
    setCompleting(true);
    void (async () => {
      try {
        await apiClient.post("/api/v1/channels/partner/um-clique", body);
        toast.success(t("WhatsApp connected. Messages are already coming in here."));
        await load();
      } catch (e) {
        toast.error(e instanceof Error ? t(e.message) : t("Couldn't connect."));
      } finally {
        setCompleting(false);
      }
    })();
  }, [params, router, t]);

  const openConnection = async () => {
    setOpening(true);
    try {
      const r = await apiClient.post<{ data: { url: string } }>(
        "/api/v1/channels/partner/um-clique",
        {
          acao: "iniciar",
          coexistencia: coexistence,
        },
      );
      window.location.assign(r.data.url);
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("We couldn't open the connection."));
      setOpening(false);
    }
  };

  const connect = async () => {
    setSaving(true);
    try {
      const r = await apiClient.post<{ data: Connected }>("/api/v1/channels/partner", {
        account_id: accountId,
        api_key: apiKey,
      });
      setRecentlyConnected(r.data);
      setApiKey("");
      toast.success(t("Channel connected."));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? t(e.message) : t("Couldn't connect."));
    } finally {
      setSaving(false);
    }
  };

  const labelLocal2 = estado?.label ?? t("partner provider");
  const connectedLocal = estado?.connected ?? false;
  const byInstallation = connectedLocal && (estado?.pela_instalacao ?? false);
  const showOneClick = (estado?.um_clique ?? false) && (!connectedLocal || byInstallation);
  const showKeyOwn =
    !(estado?.um_clique ?? false) || useKeyOwn || (connectedLocal && !byInstallation);

  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">
              {t("Connect via")} {labelLocal2}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "An official number (WhatsApp Business) connected through your provider. Messages come in and out through the CRM, and the approved templates are the same ones from your account.",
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
            <p className="font-medium">{estado?.display_name ?? t("Connected number")}</p>
            <p className="text-xs text-muted-foreground">
              {estado?.phone_number ?? t("no number provided")} · {estado?.status ?? "—"}
            </p>
            <div className="mt-2 empty:hidden">
              <NumberDefect status={estado?.status} motivo={estado?.status_reason} />
            </div>
          </div>
        )}

        {estado?.channel_session_id && <ChannelAiAccess channelId={estado.channel_session_id} />}
        {estado?.channel_session_id && (
          <div>
            <RenameConnection
              channelId={estado.channel_session_id}
              currentName={estado.display_name}
              onSaved={load}
            />
          </div>
        )}
        {completing && (
          <p className="text-sm text-muted-foreground" role="status">
            {t("Completing the connection…")}
          </p>
        )}

        {showOneClick && (
          <div className="flex flex-col gap-3 rounded-md border border-border p-3">
            <div>
              <p className="text-sm font-medium">
                {connectedLocal ? t("Reconnect WhatsApp") : t("Connect WhatsApp in one click")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  "Opens the Meta window: you sign in with the company's Facebook, choose the number and confirm. You don't need a provider account, and the webhook is set up automatically.",
                )}
              </p>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">{t("How the number is today")}</legend>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="parceiro-coexistencia"
                  className="mt-1"
                  checked={coexistence}
                  onChange={() => setCoexistence(true)}
                />
                <span>
                  {t("The number already uses the WhatsApp Business app")}
                  <span className="block text-xs text-muted-foreground">
                    {t(
                      "It keeps working on the phone. Meta shows a QR code to scan with the app.",
                    )}
                  </span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="parceiro-coexistencia"
                  className="mt-1"
                  checked={!coexistence}
                  onChange={() => setCoexistence(false)}
                />
                <span>
                  {t("New number, or one already on the official API")}
                  <span className="block text-xs text-muted-foreground">
                    {t("Only through the CRM, without the app on the phone.")}
                  </span>
                </span>
              </label>
            </fieldset>
            <div>
              <Button onClick={openConnection} disabled={opening || completing}>
                {opening
                  ? t("Opening…")
                  : connectedLocal
                    ? t("Reconnect my WhatsApp")
                    : t("Connect my WhatsApp")}
              </Button>
            </div>
            {!connectedLocal && !useKeyOwn && (
              <button
                type="button"
                className="self-start text-xs text-muted-foreground underline underline-offset-4"
                onClick={() => setUseKeyOwn(true)}
              >
                {t("I already have an account at")} {labelLocal2}
                {t(": use my key")}
              </button>
            )}
          </div>
        )}

        {showKeyOwn && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="parceiro-conta">{t("Account")}</Label>
              <Input
                id="parceiro-conta"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                placeholder={t("id of the account connected at the provider")}
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {t("It's the number's identifier in the provider's dashboard — not Meta's.")}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="parceiro-chave">{t("API key")}</Label>
              <Input
                id="parceiro-chave"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  estado?.has_api_key ? t("saved — fill in to replace it") : t("Paste the key")
                }
                autoComplete="off"
              />
              <p className="text-xs text-muted-foreground">
                {t(
                  "Saved encrypted. Once saved it isn't shown again — to change it, paste the new one.",
                )}
              </p>
            </div>

            <div>
              <Button onClick={connect} disabled={saving || !accountId || !apiKey}>
                {saving ? t("Verifying…") : connectedLocal ? t("Reconnect") : t("Connect")}
              </Button>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t("The credential is tested against the provider before it's saved.")}
              </p>
            </div>
          </div>
        )}
      </Card>

      {recentlyConnected?.webhook_automatico && (
        <Card className="flex flex-col gap-1 p-4">
          <h3 className="text-sm font-semibold">{t("Webhook configured")}</h3>
          <p className="text-xs text-muted-foreground">
            {t(
              "The installation registered the webhook at the provider: only this number's events reach this organization. There's nothing to paste.",
            )}
          </p>
        </Card>
      )}

      {recentlyConnected && !recentlyConnected.webhook_automatico && (
        <Card className="flex flex-col gap-4 border-warning/40 bg-warning-bg p-4">
          <div>
            <h3 className="text-sm font-semibold">{t("Receiving isn't connected yet")}</h3>
            <p className="text-xs text-muted-foreground">
              {t("Paste the two values below into your provider's webhook. Without this the CRM")}{" "}
              <strong>{t("sends but doesn't receive")}</strong>
              {t(": the client's reply never arrives, and nothing on screen warns you. The secret appears")}{" "}
              <strong>{t("only once")}</strong>
              {t(" — if you leave this screen without copying it, delete the connection and connect again to generate another one.")}
            </p>
          </div>
          <ToPaste rotulo={t("Webhook URL")} valor={recentlyConnected.webhook_url} />
          {recentlyConnected.webhook_secret && (
            <ToPaste rotulo={t("Secret (signature)")} valor={recentlyConnected.webhook_secret} />
          )}
          <p className="text-xs text-muted-foreground">
            {t(
              "In the webhook subscription on the provider, fill the account filter (accountIds) with this number's Account: that way only its events arrive here.",
            )}
          </p>
          {recentlyConnected.quality_rating && (
            <p className="text-xs text-muted-foreground">
              {t("Number quality according to the platform:")} {recentlyConnected.quality_rating}
            </p>
          )}
        </Card>
      )}

      {connectedLocal && !recentlyConnected && estado?.webhook_automatico && (
        <Card className="flex flex-col gap-1 p-4">
          <h3 className="text-sm font-semibold">Webhook</h3>
          <p className="text-xs text-muted-foreground">
            {t("Set up automatically at the provider: only this number's events arrive here.")}
          </p>
        </Card>
      )}

      {connectedLocal && !recentlyConnected && !estado?.webhook_automatico && estado?.webhook_url && (
        <Card className="flex flex-col gap-3 p-4">
          <div>
            <h3 className="text-sm font-semibold">Webhook</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "The address the provider uses to deliver messages. The secret isn't shown again — to generate another one, delete the connection and connect again.",
              )}
            </p>
          </div>
          <ToPaste rotulo={t("Webhook URL")} valor={estado.webhook_url} />
          <p className="text-xs text-muted-foreground">
            {t(
              "In the webhook subscription on the provider, fill the account filter (accountIds) with this number's Account: that way only its events arrive here.",
            )}
          </p>
        </Card>
      )}

      {connectedLocal && !byInstallation ? (
        <IntegrationTarget
          campos={[
            { rotulo: t("API endpoint"), valor: estado?.endpoint ?? null },
            { rotulo: t("Account"), valor: estado?.account_id ?? null },
          ]}
          ajuda={
            <div className="space-y-1.5">
              <p>
                {t(
                  "The API key is in the provider's dashboard, on the connected account — this CRM doesn't display it back.",
                )}
              </p>
              <p>
                {t(
                  "A number's webhook points to a single destination. For both CRMs to receive at the same time, one of them needs to forward the messages to the other.",
                )}
              </p>
            </div>
          }
          aviso={
            <>
              {t("A number has a single webhook.")}{" "}
              {t(
                "To operate in two CRMs at the same time, set up message forwarding.",
              )}
            </>
          }
        />
      ) : null}
    </div>
  );
}
