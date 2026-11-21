"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { emitNotification } from "@/lib/notifications/emit";
import {
  areAlertsEnabled,
  assinarPermissao,
  getPermission,
  requestPermission,
  setAlertsEnabled,
  type NotificationPermissionState,
} from "@/lib/notifications/permission";
import { encerrarPushDesteAparelho, syncPushSubscription } from "@/lib/notifications/push_client";
import { ensureNotifyServiceWorker } from "@/lib/notifications/service_worker";
import { resumeAudio } from "@/lib/notifications/sounds";

function confirmOnOs(on: boolean): void {
  emitNotification({
    kind: "alerts_toggle",
    title: on ? "Alerts on" : "Alerts off",
    body: on
      ? "New messages show up in the system tray."
      : "This browser will no longer notify you in the tray.",
    force: true,
    sound: on ? "success" : "failure",
  });
}

function permissaoNoServidor(): NotificationPermissionState {
  return "unsupported";
}

export function useNotificationPermission(): {
  permission: NotificationPermissionState;
  enabled: boolean;
  request: () => Promise<NotificationPermissionState>;
  setEnabled: (on: boolean) => void;
} {
  /** ⚠️ LIDA NO RENDER, NÃO NUM EFEITO — e isso conserta uma tela, não um teste. */
  const permission = useSyncExternalStore(assinarPermissao, getPermission, permissaoNoServidor);
  const [enabled, setEnabledState] = useState(false);

  useEffect(() => {
    setEnabledState(areAlertsEnabled());
  }, []);

  const request = useCallback(async () => {
    await resumeAudio();
    const next = await requestPermission();
    if (next === "granted") {
      setAlertsEnabled(true);
      setEnabledState(true);
      void ensureNotifyServiceWorker().then(() => syncPushSubscription());
      confirmOnOs(true);
    }
    return next;
  }, []);

  const setEnabled = useCallback((on: boolean) => {
    setAlertsEnabled(on);
    setEnabledState(on);
    if (on) {
      void resumeAudio();
      void ensureNotifyServiceWorker().then(() => syncPushSubscription());
    } else {
      void encerrarPushDesteAparelho();
    }
    confirmOnOs(on);
  }, []);

  return { permission, enabled, request, setEnabled };
}
