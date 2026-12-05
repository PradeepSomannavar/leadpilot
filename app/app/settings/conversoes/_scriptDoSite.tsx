"use client";

import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { EstadoDaCaptura } from "@/lib/plataformas-de-anuncio/landing-config";

const subscribe = () => () => {};
const clientOrigin = () => window.location.origin;
const serverOrigin = () => "";
const escapeAttribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function ScriptDoSite({
  slug,
  google,
  meta,
  idioma,
}: {
  slug: string;
  google: EstadoDaCaptura | null;
  meta: EstadoDaCaptura | null;
  idioma: Idioma;
}) {
  const t = (text: string) => translate(text, idioma);
  const origin = useSyncExternalStore(subscribe, clientOrigin, serverOrigin);
  const configs = [
    ["google", google],
    ["meta", meta],
  ] as const;
  const attributes = configs
    .filter(([, config]) => config?.habilitada)
    .map(
      ([platform, config]) =>
        `data-${platform}-whatsapp="${escapeAttribute(config!.whatsappE164.replace(/\D/g, ""))}"`,
    );
  const snippet =
    origin && attributes.length
      ? `<script defer src="${escapeAttribute(origin)}/rastreio/v1.js" data-org="${escapeAttribute(slug)}" ${attributes.join(" ")} referrerpolicy="no-referrer"></script>`
      : "";
  return (
    <section className="flex flex-col gap-3 rounded-md border p-4" data-testid="script-do-site">
      <h2 className="text-lg font-semibold">{t("Script to install on your site")}</h2>
      <p className="text-sm text-muted-foreground">
        {t(
          "Save and turn on capture for Google or the site. Then copy this script once for all pages of your site, before closing the head. If you change the configured numbers, copy the script again.",
        )}
      </p>
      {snippet ? (
        <>
          <code className="block overflow-x-auto rounded-md bg-muted/50 p-2 text-xs break-all">
            {snippet}
          </code>
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              if (await copyToClipboard(snippet)) toast.success(t("Script copied."));
              else toast.error(t("Couldn't copy — select and copy manually."));
            }}
          >
            {t("Copy site script")}
          </Button>
        </>
      ) : (
        <p className="text-sm">
          {t("The script appears after an active capture is saved.")}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {t(
          "Keep the normal WhatsApp links on your buttons. The script only adjusts the links for the configured numbers, including ones added later. With no source recognized, the original link stays as is.",
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {t(
          "The source stays in the same tab and domain during navigation. A new campaign replaces the previous one. On click, the CRM generates the code in the message; it needs to be sent by the visitor. The message used is the one you saved in the capture.",
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {t(
          'To avoid storing the source in the tab, add data-storage="none" to the script. To exclude a link, add data-rastreio-ignorar to it. Buttons controlled only by JavaScript and shortened links need adaptation on the site.',
        )}
      </p>
      <p className="text-sm text-muted-foreground">
        {t(
          "Test by opening the site with a campaign's parameters, navigating to another page, and clicking WhatsApp. Check the code in the message and the source on the contact. UTMs identify the campaign in the CRM; they don't guarantee conversion attribution by Meta.",
        )}
      </p>
    </section>
  );
}
