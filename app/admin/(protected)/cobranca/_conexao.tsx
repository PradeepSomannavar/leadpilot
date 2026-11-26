"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";

interface ManualNotice {
  url: string;
  segredo: string;
  eventos: string[];
}

/** A value the owner takes to the provider dashboard: visible, with a copy button. */
function CopyableField({ rotulo: label, valor: value, botao: button }: { rotulo: string; valor: string; botao: string }) {
  const t = useT();
  async function copy() {
    // The helper also works on http://IP (self-hosted without HTTPS), where the browser clipboard API is unavailable.
    if (await copyToClipboard(value)) toast.success(t("Copied."));
    else toast.error(t("I couldn't copy it. Select the text and copy it by hand."));
  }
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="break-all rounded-md bg-muted px-2 py-1 text-xs">{value}</code>
        <Button size="sm" variant="outline" onClick={() => void copy()}>
          {button}
        </Button>
      </div>
    </div>
  );
}

/**
 * Connection (spec §7a): the owner chooses a provider (a sentence explains what
 * each is for), pastes the key, the server tests it, records the payment notice, and …
 */
export function ConexaoDaCobranca({
  provedor: provider,
  modo,
  last4,
  urlDoWebhook,
}: {
  provedor: string | null;
  modo: string | null;
  last4: string | null;
  urlDoWebhook: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [selected, setSelected] = useState<ProvedorDeCobranca>(provider === "asaas" ? "asaas" : "stripe");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [toPublish, setToPublish] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState<ManualNotice | null>(null);
  const asaas = selected === "asaas";
  // The last segment is the provider (`urlDoWebhookDaCobranca`); changing it here avoids sending the server env to the screen.
  const selectedUrl = urlDoWebhook === null ? null : urlDoWebhook.replace(/\/[a-z]+$/, `/${selected}`);

  async function connect(confirm: boolean) {
    setBusy(true);
    setError(null);
    try {
      const { data: r } = await apiClient.post<{ data: { modo: string; webhook: "automatico" | { manual: ManualNotice }; publicadas: number } }>(
        "/api/v1/admin/cobranca/conexao",
        { provedor: selected, chave: apiKey.trim(), ...(confirm ? { confirmar_publicacao: true } : {}) },
      );
      setApiKey("");
      setToPublish(null);
      setManual(r.webhook === "automatico" ? null : r.webhook.manual);
      if (r.webhook === "automatico") {
        toast.success(
          t(r.modo === "producao" ? "Connected in production: the next charges are real." : "Connected in test mode: no payment is real."),
        );
      } else {
        // "Connected" alone would let the owner leave the screen with the notice still to be configured.
        toast.warning(t("Connected. One step left: register the notification in Asaas (see below)."));
      }
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === "publicacao_requer_confirmacao") {
        setToPublish(Number(e.details?.assinaturas_de_teste ?? 0));
      } else if (e instanceof ApiError) {
        setError(e.message);
      } else {
        showApiError(e);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-2xl space-y-4 p-6">
      {selectedUrl === null && (
        // Before clicking, not after a 422: the address comes from the installation, outside this screen.
        <p role="alert" className="rounded-md border p-3 text-sm">
          {asaas
            ? t("Asaas only sends payment notifications to a public https address (e.g.: https://crm.example.com). Set up the system's domain with HTTPS and come back here.")
            : t("Stripe only sends payment notifications to a public https address (e.g.: https://crm.example.com). Set up the system's domain with HTTPS and come back here.")}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{t("Payment provider")}</h2>
        {modo && <Badge variant={modo === "producao" ? "success" : "warning"}>{t(modo === "producao" ? "PRODUCTION" : "TEST MODE")}</Badge>}
      </div>
      {last4 && (
        <p className="text-sm">
          {t("Connected key:")} …{last4}
        </p>
      )}
      <div className="space-y-1">
        <Label htmlFor="provedor">{t("Provider")}</Label>
        <select
          id="provedor"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={selected}
          onChange={(e) => setSelected(e.target.value === "asaas" ? "asaas" : "stripe")}
        >
          <option value="stripe">Stripe</option>
          <option value="asaas">Asaas</option>
        </select>
        <ul className="space-y-1 pt-1 text-sm text-muted-foreground">
          <li>
            <span className="font-medium text-foreground">Asaas</span>
            {" — "}
            {t("every month the customer receives the charge and pays by Pix, bank slip or card: the way Brazilians pay. It asks for the tax ID (CPF or CNPJ). Recommended if your customers are in Brazil.")}
          </li>
          <li>
            <span className="font-medium text-foreground">Stripe</span>
            {" — "}
            {t("charges the card automatically every month and accepts bank slips, but doesn't have Pix.")}
          </li>
        </ul>
      </div>
      <div className="space-y-1">
        <Label htmlFor="chave-secreta">{asaas ? t("Asaas API key") : t("Secret key")}</Label>
        <Input
          id="chave-secreta"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={asaas ? "$aact_hmlg_…" : "sk_test_… / rk_test_…"}
        />
        <p className="text-xs text-muted-foreground">
          {asaas
            ? t("In Asaas: menu Integrations › API keys. Start with the Asaas sandbox account; switch to the production key when the test purchase works.")
            : t("In Stripe: Developers › API keys. Start with the test key; switch to the production one when the test purchase works.")}
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-error-fg">
          {error}
        </p>
      )}
      {toPublish !== null && (
        <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
          <p>
            {(toPublish === 1 ? t("{n} company subscribed in test mode. When you go live, it goes back to the free trial and needs to subscribe again with a real card.") : t("{n} companies subscribed in test mode. When you go live, they go back to the free trial and need to subscribe again with a real card.")).replace(
              "{n}",
              String(toPublish),
            )}
          </p>
          <Button disabled={busy} onClick={() => void connect(true)}>
            {t("Go live anyway")}
          </Button>
        </div>
      )}
      <Button disabled={busy || apiKey.trim().length < 10 || selectedUrl === null} onClick={() => void connect(false)}>
        {t("Test and connect")}
      </Button>
      {selectedUrl && (
        <p className="text-xs text-muted-foreground">
          {t("Payment notifications arrive at")} <code>{selectedUrl}</code>
        </p>
      )}
      {manual && (
        <section
          aria-label={t("One step left: register the payment notification in Asaas")}
          className="space-y-3 rounded-md border bg-warning-bg p-4 text-sm text-warning-fg"
        >
          <h3 className="font-semibold">{t("One step left: register the payment notification in Asaas")}</h3>
          <p>
            {t("Asaas didn't let the system register the notification on its own. In Asaas, open Integrations › Webhooks. If there's already a notification with the address below, edit it and change only the token; if not, click Add and fill it in like this:")}
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("Name: System billing")}</li>
            <li>{t("Email: yours (Asaas tells you through it if notifications stop)")}</li>
            <li>{t("API version: v3")}</li>
            <li>{t("Webhook enabled: Yes")}</li>
            <li>{t("Sync queue enabled: Yes")}</li>
            <li>{t("Delivery type: Sequential")}</li>
          </ul>
          <CopyableField rotulo={t("Notification URL")} valor={manual.url} botao={t("Copy URL")} />
          <CopyableField rotulo={t("Authentication token")} valor={manual.segredo} botao={t("Copy token")} />
          <div className="space-y-1">
            <p className="text-xs font-medium">{t("Events: check these, one by one")}</p>
            <ul className="space-y-0.5 font-mono text-xs">
              {manual.eventos.map((eventName) => (
                <li key={eventName} data-evento>
                  {eventName}
                </li>
              ))}
            </ul>
          </div>
          <p>{t("The token appears only now: if you leave this screen without copying it, connect again to generate another one.")}</p>
          <p>{t("When the first notification arrives, the step gets checked in the Overview.")}</p>
          <Button variant="outline" onClick={() => setManual(null)}>
            {t("Done, I've registered it")}
          </Button>
        </section>
      )}
    </Card>
  );
}
