"use client";

import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import * as React from "react";
import { useRouter } from "next/navigation";

import { GoogleLogo } from "@/lib/ui/icons";

/** Google Calendar connection card, including the case where no calendar is connected. */
export function CartaoDaConexaoGoogle({
  configurado: configured,
  falta: missingSettings,
  contaConectada: connectedAccount,
  enderecoDeRetorno: redirectUri,
  linkDeConfiguracao: settingsLink,
}: {
  configurado: boolean;
  /**
   * Link to the OAuth app screen in the platform admin area for those who can
   * fix the configuration. Provided only to installation administrators.
   */
  linkDeConfiguracao?: string;
  /** Names of the missing settings, so the screen can explain why the button is hidden. */
  falta: string[];
  contaConectada?: string | null;
  /** The exact redirect URI Google requires. See the JSX block below. */
  enderecoDeRetorno?: string;
}) {
  const t = useT();
  const router = useRouter();
  const [disconnecting, setDisconnecting] = React.useState(false);

  if (!configured) {
    return (
      <div
        data-testid="google-nao-configurado"
        className="rounded-lg border border-border bg-surface-elevated/50 p-3"
      >
        <p className="text-sm font-medium text-text">{t("Syncing with Google isn't available yet")}</p>
        {/*
          Two messages for two different audiences.

          Installation administrators can fix this. Listing environment
          variables would mislead them: credentials have been registered
          through the UI since migration 0201. For other users, keep explaining
          what is missing without linking to a screen that calls `notFound()`.
        */}
        {settingsLink ? (
          <p className="mt-1 text-xs leading-4 text-text-muted">
            {t("This installation's Google app still needs to be registered. It takes a minute and you can do it right here.")}
          </p>
        ) : (
          <p className="mt-1 text-xs leading-4 text-text-muted">
            {t("This installation doesn't have Google credentials set up — this isn't anything you did. Whoever installed the system needs to configure")}
            {missingSettings.length > 0 ? (
              <>
                {" "}
                <span data-testid="o-que-falta" className="font-mono text-[11px]">
                  {missingSettings.join(` ${t("and")} `)}
                </span>
              </>
            ) : (
              ` ${t("the credentials")}`
            )}
          </p>
        )}
        {settingsLink ? (
          <a
            href={settingsLink}
            data-testid="ir-configurar-google"
            className="mt-2 inline-block text-xs font-medium text-accent underline underline-offset-2 hover:text-accent-strong"
          >
            {t("Register your Google credentials")}
          </a>
        ) : null}
        {redirectUri ? (
          <p className="mt-2 text-xs leading-4 text-text-muted">
            {/* ⚠️ Omitting this block has already cost a troubleshooting session.
                Google compares the redirect URI byte for byte and returns
                `redirect_uri_mismatch`, which points attention at Google rather
                than the differing address. With no guidance, administrators entered
                the app address (`http://.../`) instead of the route. The exact URI
                is now visible and can be copied. */}
            {t("And, in the Google console, register this redirect address —")}{" "}
            <span className="font-medium">{t("exactly like this")}</span>:{" "}
            <code
              data-testid="endereco-de-retorno"
              className="select-all break-all font-mono text-[11px] text-text"
            >
              {redirectUri}
            </code>
          </p>
        ) : null}
        <p className="mt-2 text-xs leading-4 text-text-muted">
          {t("Until then the calendar works normally, it just doesn't exchange appointments with Google.")}
        </p>
      </div>
    );
  }

  if (connectedAccount) {
    return (
      <div
        data-testid="google-conectado"
        className="flex items-center gap-2 rounded-lg border border-border bg-surface p-3"
      >
        <GoogleLogo size={16} weight="bold" className="shrink-0 text-text-muted" aria-hidden />
        <p className="min-w-0 flex-1 truncate text-sm">
          <span className="text-text-muted">{t("Calendar connected:")} </span>
          <span className="font-medium">{connectedAccount}</span>
        </p>
        <a href="/app/settings/tenant/agenda" className="text-xs underline">{t("Configure your calendars")}</a>
        <Button
          variant="outline"
          size="sm"
          data-testid="desconectar-google"
          disabled={disconnecting}
          onClick={() => {
            setDisconnecting(true);
            void fetch("/api/v1/agenda/google/desconectar", { method: "DELETE" })
              .then(async (r) => {
                if (!r.ok) throw new Error(await r.text());
                // Use `refresh`, not local state: the server knows whether
                // the connection has been removed.
                router.refresh();
              })
              .catch(() => setDisconnecting(false));
          }}
        >
          {disconnecting ? t("Disconnecting…") : t("Disconnect")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3">
      <p className="min-w-0 flex-1 text-sm text-text-muted">
        {t("Connect your Google Calendar to see here what's already booked there — and send there what gets booked here.")}
      </p>
      <Button variant="outline" size="sm" data-testid="conectar-google" asChild>
        <a href="/api/v1/agenda/google/connect">
          <GoogleLogo size={16} weight="bold" aria-hidden />
          <span>{t("Connect Google")}</span>
        </a>
      </Button>
    </div>
  );
}
