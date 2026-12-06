"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { ensureNotifyServiceWorker } from "@/lib/notifications/service_worker";
import { appState, type DeviceEnvironment } from "@/lib/pwa/estado-da-instalacao";
import { requestInstallation, useInstallationRequest } from "@/lib/pwa/pedido-de-instalacao";

type Aparelho = Omit<DeviceEnvironment, "temPedido">;

interface NavegadorComExtras {
  readonly standalone?: boolean;
  readonly userAgentData?: { readonly mobile?: boolean };
}

/** Lido depois de montar: o servidor não conhece aparelho, navegador nem endereço. */
async function lerAparelho(): Promise<Aparelho> {
  const seguro = window.isSecureContext;
  // Registrar é também a prova: https com certificado não reconhecido recusa.
  const registro = seguro ? await ensureNotifyServiceWorker() : null;
  const extras = navigator as Navigator & NavegadorComExtras;
  return {
    seguro,
    swOk: registro !== null,
    standalone: window.matchMedia("(display-mode: standalone)").matches || extras.standalone === true,
    ua: navigator.userAgent,
    plataforma: navigator.platform,
    toques: navigator.maxTouchPoints,
    celularPelaDica: extras.userAgentData?.mobile === true,
    dedo: window.matchMedia("(pointer: coarse)").matches,
  };
}

function Caixa({ estado, children }: { estado: string; children: ReactNode }) {
  return (
    <Card data-testid={`app-${estado}`} className="flex flex-col gap-3 p-4 text-sm">
      {children}
    </Card>
  );
}

export function AplicativoNoCelular() {
  const t = useT();
  const temPedido = useInstallationRequest();
  const [aparelho, setAparelho] = useState<Aparelho | null>(null);

  useEffect(() => {
    let vivo = true;
    void lerAparelho().then((lido) => {
      if (vivo) setAparelho(lido);
    });
    return () => {
      vivo = false;
    };
  }, []);

  if (!aparelho) return null;
  const estado = appState({ ...aparelho, temPedido });
  const avisos = (
    <Link
      href="/app/settings/notifications"
      className="inline-flex min-h-11 items-center font-medium text-accent underline-offset-4 hover:underline"
    >
      {t("Turn on alerts in Notifications")}
    </Link>
  );

  switch (estado) {
    case "sem-https":
      return (
        <Caixa estado={estado}>
          <p className="font-medium">{t("This installation doesn't have a mobile app.")}</p>
          <p className="text-muted-foreground">
            {t(
              "The address doesn't use a secure connection (https), and without it no browser installs the app or delivers alerts with the app closed. Whoever manages the server can set up a domain with https.",
            )}
          </p>
        </Caixa>
      );
    case "sem-sw":
      return (
        <Caixa estado={estado}>
          <p className="font-medium">{t("This browser couldn't prepare the app at this address.")}</p>
          <p className="text-muted-foreground">
            {t("If the system was just updated, wait a moment and reload the page.")}
          </p>
          <p className="text-muted-foreground">
            {t(
              "This happens in private mode and when the address's security certificate isn't recognized. Open the address in Chrome or Safari, outside private mode; if it continues, whoever manages the server needs a valid certificate.",
            )}
          </p>
        </Caixa>
      );
    case "instalado":
      return (
        <Caixa estado={estado}>
          <p className="font-medium">{t("You're already using the app.")}</p>
          {avisos}
        </Caixa>
      );
    case "iphone-embutido":
    case "android-embutido":
      return (
        <Caixa estado={estado}>
          <p className="font-medium">
            {t("This browser, opened from inside another app, doesn't install the app.")}
          </p>
          <p className="text-muted-foreground">
            {estado === "iphone-embutido"
              ? t("Tap the menu (⋯) and choose Open in Safari. Then come back to this screen.")
              : t("Tap the menu (⋮) and choose Open in Chrome. Then come back to this screen.")}
          </p>
        </Caixa>
      );
    case "iphone":
    case "iphone-outro-navegador":
      return (
        <Caixa estado={estado}>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              {estado === "iphone"
                ? t("Tap Share, in Safari's bar.")
                : t("Tap Share, in the menu or the browser's address bar.")}
            </li>
            <li>{t("Choose Add to Home Screen.")}</li>
            <li>{t("Open it from the new icon, sign in again with your email and password and turn on alerts in Notifications.")}</li>
          </ol>
          <p className="text-muted-foreground">
            {t("On iPhone, alerts only work in the app opened from the home screen, with iOS 16.4 or newer.")}
          </p>
          {estado === "iphone" && (
            <p className="text-muted-foreground">
              {t(
                "Can't find the option? If the link was opened by another app (like WhatsApp), tap Open in Safari and repeat.",
              )}
            </p>
          )}
        </Caixa>
      );
    case "android-botao":
      return (
        <Caixa estado={estado}>
          <p>{t("Install the app to open it from the icon and receive alerts.")}</p>
          <Button size="lg" className="self-start" onClick={() => void requestInstallation()}>
            {t("Install app")}
          </Button>
          {avisos}
        </Caixa>
      );
    case "android-menu":
      return (
        <Caixa estado={estado}>
          <p>{t("In the browser menu (⋮), tap Install app or Add to home screen.")}</p>
          <p className="text-muted-foreground">
            {t("Then open it from the new icon and turn on alerts in Notifications.")}
          </p>
          <p className="text-muted-foreground">
            {t(
              "Can't find the option? If the link was opened by another app (like WhatsApp), tap the menu (⋮), choose Open in Chrome and repeat.",
            )}
          </p>
        </Caixa>
      );
    case "outro":
      return (
        <Caixa estado={estado}>
          <p>
            {t(
              "Open this address on your phone. On a computer, Chrome and Edge install it from the icon in the address bar.",
            )}
          </p>
        </Caixa>
      );
  }
}
