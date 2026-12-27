"use client";

import { useT } from "@/hooks/i18n/useT";

import { useState, useSyncExternalStore } from "react";

import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { useNotificationPermission } from "@/hooks/notifications/useNotificationPermission";
import {
  isDeviceReason,
  endPushOnThisDevice,
  pushDoesNotDeliver,
  syncPushSubscription,
  type PushSubscriptionResult,
} from "@/lib/notifications/push_client";
import {
  NOTIFY_UI_CATEGORIES,
  MOBILE_ONLY,
  isAnyPushEnabled,
  subscribeToPrefs,
  getPrefsSnapshot,
  getServerPrefsSnapshot,
  saveChannel,
  effectivePush,
  type NotifyCategory,
  type NotifyChannelPref,
} from "@/lib/notifications/prefs";

const LABELS: Record<NotifyCategory, string> = {
  message: "New message",
  lead_assigned: "Lead assigned to you",
  lead_won: "Lead won",
  lead_lost: "Lead lost",
  mention: "You were mentioned",
  call_inbound: "Incoming call",
  handoff: "The AI handed a conversation to the team",
  stage_alert: "Deal entered a stage that alerts",
};

export function NotificationPrefsClient() {
  const t = useT();
  const { permission, request } = useNotificationPermission();
  const prefs = useSyncExternalStore(subscribeToPrefs, getPrefsSnapshot, getServerPrefsSnapshot);
  const denied = permission === "denied";
  const unsupported = permission === "unsupported";
  // A inscrição que não pegou (issues #3116 e #3164). `null` = nada a dizer.
  const [recusaDoPush, setRecusaDoPush] = useState<PushSubscriptionResult | null>(null);
  // A linha cujo interruptor produziu a recusa: a frase aparece embaixo dela.
  const [linhaDaRecusa, setLinhaDaRecusa] = useState<NotifyCategory>("message");

  /** A FRASE, POR CAUSA (issue #3164). */
  function textoDaInscricao(r: PushSubscriptionResult): string | null {
    if (r.situacao === "sem_rede")
      return t(
        "I couldn't reach the server, so this device wasn't subscribed: check the internet and turn Push on again.",
      );
    if (r.situacao === "recusado")
      return t(
        "The server rejected this device's subscription, so alerts won't arrive: the Push switch went back to off.",
      );
    if (r.situacao !== "ignorado" || !isDeviceReason(r.motivo)) return null;
    switch (r.motivo) {
      case "sem_service_worker":
        return t(
          "This browser didn't register the alerts service worker: with the site closed, this device doesn't receive alerts.",
        );
      case "sem_vapid":
        return null;
      case "inscricao_incompleta":
        return t(
          "The browser didn't return complete Push subscription data for this device, so alerts won't arrive: the switch went back to off.",
        );
      case "navegador_recusou":
        return t(
          "The browser refused to create this device's Push subscription, so alerts won't arrive: the switch went back to off.",
        );
    }
  }

  async function onToggle(category: NotifyCategory, channel: NotifyChannelPref, on: boolean) {
    if (channel === "push" && on) {
      if (permission !== "granted") {
        const next = await request();
        if (next !== "granted") return;
      }
    }
    const prefsNovas = saveChannel(category, channel, on);
    if (channel !== "push") return;
    // Cada tipo é um interruptor próprio. O aparelho só sai do push quando
    // todos estão desligados;
    if (!isAnyPushEnabled(prefsNovas)) {
      setRecusaDoPush(null);
      await endPushOnThisDevice();
      return;
    }
    const resultado = await syncPushSubscription();
    setLinhaDaRecusa(category);
    // ⚠️ DIZER e DESLIGAR são decisões separadas (#3157). Quem decide se o
    // interruptor volta a desligar é `pushNaoEntrega`, pela CAUSA:
    if (on && pushDoesNotDeliver(resultado)) saveChannel(category, "push", false);
    setRecusaDoPush(resultado && textoDaInscricao(resultado) ? resultado : null);
  }

  return (
    <Card className="p-0">
      <table className="w-full text-sm">
        <thead className="border-b">
          <tr>
            <th className="px-4 py-3 text-left font-medium">{t("Category")}</th>
            <th className="px-4 py-3 text-center font-medium">Email</th>
            <th className="px-4 py-3 text-center font-medium">In-app</th>
            <th className="px-4 py-3 text-center font-medium">Push</th>
          </tr>
        </thead>
        <tbody>
          {NOTIFY_UI_CATEGORIES.map((cat) => (
            <tr key={cat} className="border-b last:border-0">
              <td className="px-4 py-3">
                {t(LABELS[cat])}
                {cat === "message" && denied ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t(
                      "The browser blocked notifications. Allow them in the site settings and reload.",
                    )}
                  </p>
                ) : null}
                {cat === "message" ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t("Each alert turns on and off on its own in Push. Turning them all off ends this device's alerts outside the app.")}
                  </p>
                ) : null}
                {cat === linhaDaRecusa && recusaDoPush !== null ? (
                  <div
                    className={`mt-1 text-xs ${pushDoesNotDeliver(recusaDoPush) ? "text-destructive" : "text-muted-foreground"}`}
                    data-testid="push-recusado"
                    data-motivo={
                      recusaDoPush.situacao === "ignorado"
                        ? recusaDoPush.motivo
                        : recusaDoPush.situacao
                    }
                    role={pushDoesNotDeliver(recusaDoPush) ? "alert" : "status"}
                  >
                    <p>{textoDaInscricao(recusaDoPush)}</p>
                    {recusaDoPush.situacao === "recusado" && recusaDoPush.motivo ? (
                      <p className="mt-0.5">{recusaDoPush.motivo}</p>
                    ) : null}
                  </div>
                ) : null}
              </td>
              <td className="px-4 py-3 text-center">
                <Switch checked={false} disabled aria-label={`${t(LABELS[cat])} via email`} />
              </td>
              <td className="px-4 py-3 text-center">
                {MOBILE_ONLY.has(cat) ? (
                  // Dentro do app este aviso é o da Central, com som próprio.
                  <span className="text-muted-foreground" title={t("Inside the app, this alert shows up in the Alerts center.")}>
                    —
                  </span>
                ) : (
                  <Switch
                    checked={prefs[cat].in_app}
                    onCheckedChange={(on) => void onToggle(cat, "in_app", on)}
                    aria-label={`${t(LABELS[cat])} via in_app`}
                  />
                )}
              </td>
              <td className="px-4 py-3 text-center">
                <Switch
                  checked={effectivePush(prefs, cat, "push")}
                  disabled={denied || unsupported}
                  onCheckedChange={(on) => void onToggle(cat, "push", on)}
                  aria-label={`${t(LABELS[cat])} via push`}
                  data-testid={cat === "message" ? (prefs.message.push ? "alerts-toggle" : "alerts-enable") : undefined}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
