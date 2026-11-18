"use client";

import { useSyncExternalStore } from "react";

import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";

const nadaMuda = () => () => {};
/** Só https (ou localhost) tem `PushManager`: em http://IP nenhum navegador entrega push. */
const pushNesteEndereco = () => window.isSecureContext && "PushManager" in window;
// O servidor não vê o endereço pelo qual o navegador chegou: na hidratação vale
// o que ele sabe (o par existe) e, logo depois, o que o navegador diz.
const peloServidor = () => true;

/**
 * O cartão de quando o par VAPID existe. O par é condição do servidor; a outra
 * metade é do navegador, e numa instalação em http://IP a tela não pode
 * prometer aviso com a aba fechada (ADR-0006, decisão c).
 */
export function PushProntoNesteEndereco() {
  const t = useT();
  const funciona = useSyncExternalStore(nadaMuda, pushNesteEndereco, peloServidor);
  if (!funciona) {
    return (
      <Card
        data-testid="push-status-sem-https"
        className="border-amber-500/40 bg-amber-50/40 p-4 text-sm dark:bg-amber-900/10"
      >
        <p className="font-medium">{t("In this installation, notifications only appear with the site open.")}</p>
        <p className="mt-2 text-muted-foreground">
          {t(
            "This address does not use a secure connection (https), and without it no browser delivers notifications with the site closed. Whoever administers the server can set up a domain with https.",
          )}
        </p>
      </Card>
    );
  }
  return (
    <Card
      data-testid="push-status-pronto"
      className="border-amber-500/40 bg-amber-50/40 p-4 text-sm dark:bg-amber-900/10"
    >
      {t(
        "Email isn't available yet. In-app (toast) and Push (Chrome) already work for every category, including with the tab closed.",
      )}
    </Card>
  );
}
