"use client";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  useConnectOfficialChannel,
  useOfficialChannel,
  useRegisterOfficialWebhook,
} from "@/hooks/channels/useOfficialChannel";
import { copyToClipboard } from "@/lib/clipboard";
import { useT } from "@/hooks/i18n/useT";
import { ChannelAiAccess } from "./ChannelAiAccess";
import { IntegrationTarget } from "./IntegrationInstructions";

function ToPaste({
  rotulo: label,
  valor: valueLocal,
  semValor: withoutValue,
}: {
  rotulo: string;
  valor: string | null;
  semValor?: React.ReactNode;
}) {
  const t = useT();
  if (!valueLocal) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        {withoutValue}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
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

export function OfficialChannelClient() {
  const t = useT();
  const { data, isPending } = useOfficialChannel();
  const connect = useConnectOfficialChannel();
  const registerWebhook = useRegisterOfficialWebhook();
  const [form, setForm] = useState({ phone_number_id: "", waba_id: "", token: "" });

  const state = data?.data;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const r = await connect.mutateAsync(form);
    toast.success(`${t("Connected:")} ${r.data.displayName} ${r.data.phoneNumber ?? ""}`.trim());
    setForm((f) => ({ ...f, token: "" }));
  }

  if (isPending) return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;

  return (
    <div className="flex flex-col gap-4" data-testid="canal-oficial-root">
      {state?.connected ? (
        <Card className="p-4" data-testid="canal-conectado">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{state.displayName}</span>
            {state.phoneNumber ? (
              <Badge variant="outline" className="font-mono text-xs">
                {state.phoneNumber}
              </Badge>
            ) : null}
            <Badge>{state.status ?? "—"}</Badge>
            <Badge variant={state.hasToken ? "outline" : "destructive"}>
              {state.hasToken ? t("credential saved") : t("no credential")}
            </Badge>
            {state.origem ? (
              <Badge variant="outline" data-testid="origem-da-conexao">
                {t("connected via")} {t(state.origem.rotulo)}
                {state.origem.inferida ? ` ${t("(before the record)")}` : ""}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            WABA <span className="font-mono">{state.wabaId}</span> · {t("number")}{" "}
            <span className="font-mono">{state.phoneNumberId}</span>
          </p>
        </Card>
      ) : null}
      {state?.channel_session_id && <ChannelAiAccess channelId={state.channel_session_id} />}

      {state?.webhook ? (
        <Card className="flex flex-col gap-3 p-4">
          <div>
            <h2 className="font-medium">
              {state.webhookRegistro?.registrado
                ? t("Webhook registered by the installation")
                : t("Paste this into the Meta dashboard")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {state.webhookRegistro?.registrado ? (
                t(
                  "The CRM pointed this number's webhook here — there's no need to paste anything in the Meta panel. The values below are just for reference.",
                )
              ) : (
                <>
                  {t("In")} <strong>WhatsApp → {t("Configuration")}</strong>
                  {t(", in the Webhook section. Without this step the channel can send, but")}{" "}
                  <strong>{t("can't receive")}</strong>
                  {t(" — the client's replies never arrive and the 24-hour window never opens.")}
                </>
              )}
            </p>
          </div>

          {state.webhookRegistro && !state.webhookRegistro.registrado ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
              <Badge
                variant="outline"
                className="border-amber-500/60 font-normal text-amber-700 dark:text-amber-400"
              >
                {t("Webhook pending")}
              </Badge>
              <span className="text-sm">
                {state.webhookRegistro.erro ?? t("the registration hasn't been done yet")}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => registerWebhook.mutate()}
                disabled={registerWebhook.isPending}
              >
                {registerWebhook.isPending ? t("Trying…") : t("Try again")}
              </Button>
            </div>
          ) : null}

          <ToPaste rotulo={t("Callback URL")} valor={state.webhook.callbackUrl} />
          <ToPaste
            rotulo={t("Verification token")}
            valor={state.webhook.verifyToken}
            semValor={
              <span className="flex flex-col items-start gap-1">
                {state.webhook.verifyTokenOrigem === "instalacao" ? (
                  <span className="text-sm text-muted-foreground" data-testid="token-na-instalacao">
                    {t("Already registered in the installation's administration. It appears only once, when it's generated — if it wasn't saved, whoever administers the installation can generate another one in Admin › Official API (Meta).")}
                  </span>
                ) : (
                  <span className="text-sm text-destructive" data-testid="token-nao-configurado">
                    {t("Not configured yet. Whoever administers the installation registers it in Admin › Official API (Meta), and the token appears there ready to copy.")}
                  </span>
                )}
                {state.webhook.configurarEm ? (
                  <Link
                    href={state.webhook.configurarEm}
                    data-testid="abrir-app-da-meta"
                    className="text-sm font-medium underline underline-offset-2"
                  >
                    {t("Open Official API (Meta) in administration")}
                  </Link>
                ) : null}
              </span>
            }
          />
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {t("Fields to subscribe")}
            </span>
            <div className="flex flex-wrap gap-1">
              {state.webhook.fields.map((f) => (
                <Badge key={f} variant="outline" className="font-mono text-xs">
                  {f}
                </Badge>
              ))}
            </div>
          </div>
        </Card>
      ) : null}

      {state?.connected ? (
        <IntegrationTarget
          campos={[
            { rotulo: t("API endpoint"), valor: state.endpoint ?? null },
            { rotulo: t("Phone number ID"), valor: state.phoneNumberId ?? null },
            { rotulo: t("WhatsApp Business account ID"), valor: state.wabaId ?? null },
          ]}
          ajuda={
            <div className="space-y-1.5">
              <p>
                {t(
                  "The access token is created in the Meta dashboard: Business Settings → System users → generate permanent token.",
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
              {t("To operate in two CRMs at the same time, set up message forwarding.")}
            </>
          }
        />
      ) : null}

      <Card className="p-4">
        <h2 className="font-medium">
          {state?.connected ? t("Change credential") : t("Connect official channel")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("The three values come from your app on Meta (")}
          <strong>WhatsApp → {t("API configuration")}</strong>
          {t("). The credential is")} <strong>{t("validated with Meta before being saved")}</strong>
          {t(" — if the number doesn't respond, nothing is saved.")}
        </p>

        <form onSubmit={send} className="mt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="pnid">{t("Phone number ID")}</Label>
            <Input
              id="pnid"
              value={form.phone_number_id}
              onChange={(e) => setForm((f) => ({ ...f, phone_number_id: e.target.value }))}
              placeholder="1103328999528818"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="waba">{t("WhatsApp Business account ID")}</Label>
            <Input
              id="waba"
              value={form.waba_id}
              onChange={(e) => setForm((f) => ({ ...f, waba_id: e.target.value }))}
              placeholder="2434045433735175"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tok">{t("Access token")}</Label>
            <Input
              id="tok"
              type="password"
              value={form.token}
              onChange={(e) => setForm((f) => ({ ...f, token: e.target.value }))}
              placeholder={
                state?.hasToken ? t("•••• (already saved — fill in to replace it)") : "EAAG…"
              }
              required
            />
            <span className="text-xs text-muted-foreground">
              {t("Stored encrypted. It's never shown again.")}
            </span>
          </div>
          <Button type="submit" disabled={connect.isPending} data-testid="btn-conectar">
            {connect.isPending ? t("Validating with Meta…") : t("Validate and connect")}
          </Button>
        </form>
      </Card>
    </div>
  );
}
