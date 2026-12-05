"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { salvarLinkRastreavel } from "@/app/actions/settings/linksRastreaveis";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copyToClipboard } from "@/lib/clipboard";
import { randomId } from "@/lib/random-id";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import {
  mensagemComRef,
  SUFIXO_GOOGLE,
  type LinkInput,
  type LinkRastreavel,
  type MetricasLink,
} from "@/lib/plataformas-de-anuncio/rastreio/contrato";

const subscribe = () => () => {};
const initial: LinkInput = {
  name: "",
  whatsapp_e164: "",
  message_template: "Hi! I'd like to know more.",
  use_case: "site",
  utm: {},
  enabled: true,
};
const escapeAttr = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function LinksRastreaveis({
  links,
  metricas,
  idioma,
}: {
  links: LinkRastreavel[];
  metricas: MetricasLink[] | null;
  idioma: Idioma;
}) {
  const t = (v: string) => translate(v, idioma);
  const telefoneExemplo = useTelefoneExemplo();
  const router = useRouter();
  const [form, setForm] = useState<LinkInput>(initial);
  const [pending, start] = useTransition();
  const [site, setSite] = useState("");
  const [verification, setVerification] = useState("");
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => "",
  );
  const saved = links.find((l) => l.id === form.id);
  const url = saved && origin ? `${origin}/api/v1/rastreio/${saved.id}` : "";
  const snippet =
    saved && origin
      ? `<script defer src="${escapeAttr(origin)}/rastreio/v1.js" data-link-id="${saved.id}" data-whatsapp="${saved.whatsapp_e164.replace(/\D/g, "")}" referrerpolicy="no-referrer"></script>`
      : "";
  async function copy(value: string) {
    if (await copyToClipboard(value)) toast.success(t("Copied."));
    else toast.error(t("Couldn't copy — select and copy manually."));
  }
  function verify() {
    cleanup.current?.();
    let target: URL;
    try {
      target = new URL(site);
      if (target.protocol !== "https:" || target.username || target.password) throw new Error();
    } catch {
      setVerification(t("Enter the public HTTPS URL of your site."));
      return;
    }
    if (!saved) return;
    const nonce = randomId();
    target.hash = new URLSearchParams({ "rastreio-verificar": nonce }).toString();
    const popup = window.open(target.href, "_blank");
    if (!popup) {
      setVerification(t("Allow the tab to open to verify the site."));
      return;
    }
    const listener = (event: MessageEvent) => {
      if (
        event.source !== popup ||
        event.origin !== target.origin ||
        event.data?.type !== "rastreio:v1:instalado" ||
        event.data.nonce !== nonce ||
        event.data.linkId !== saved.id
      )
        return;
      cleanup.current?.();
      setVerification(
        event.data.buttons > 0
          ? t(
              "Script loaded and WhatsApp button recognized. Check the code when you click on the site.",
            )
          : t(
              "Script loaded, but no button for this number was found when the page opened.",
            ),
      );
    };
    window.addEventListener("message", listener);
    const timer = setTimeout(() => {
      cleanup.current?.();
      setVerification(
        t(
          "We couldn't confirm this automatically. Check the script, the domain, and browser blockers; this result doesn't prove the script is missing.",
        ),
      );
    }, 20_000);
    cleanup.current = () => {
      window.removeEventListener("message", listener);
      clearTimeout(timer);
    };
    setVerification(t("Checking in the open tab. Wait up to 20 seconds."));
  }
  return (
    <section className="space-y-5" data-testid="links-rastreaveis">
      <div>
        <h2 className="text-lg font-semibold">{t("Trackable links")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Create a link per campaign or button. The code links the click to the message sent by the visitor.",
          )}
        </p>
      </div>
      {metricas === null && (
        <p role="alert">
          {t("Metrics are unavailable. Refresh the page to try again.")}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              {[t("Name"), t("Clicks"), t("Contacts"), t("Deals"), t("Status"), t("Action")].map(
                (h) => (
                  <th key={h} className="p-2 text-left">
                    {t(h)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {links.map((l) => {
              const m = metricas?.find((v) => v.link_id === l.id);
              return (
                <tr key={l.id} className="border-t">
                  <td className="p-2">{l.name}</td>
                  <td>{metricas ? (m?.clicks ?? 0) : "—"}</td>
                  <td>{metricas ? (m?.contacts ?? 0) : "—"}</td>
                  <td>{metricas ? (m?.leads ?? 0) : "—"}</td>
                  <td>{t(l.enabled ? "Active" : "Disabled")}</td>
                  <td>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setForm(l);
                        setVerification("");
                        cleanup.current?.();
                      }}
                    >
                      {t("Edit")}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "Counts use the records still retained in the CRM. Clicks include repeat visits; contacts and deals are distinct per link. They don't represent unique people or the full historical total after purging.",
        )}
      </p>
      <form
        className="max-w-2xl space-y-4 rounded-md border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            try {
              const result = await salvarLinkRastreavel(form);
              if (!result.ok) {
                toast.error(t(result.error));
                return;
              }
              setForm({ ...form, id: result.id });
              toast.success(t("Link saved."));
              router.refresh();
            } catch {
              toast.error(
                t("We couldn't save this link. Refresh the page and try again."),
              );
            }
          });
        }}
      >
        <h3 className="font-medium">{t(form.id ? "Edit link" : "New link")}</h3>
        <div>
          <Label htmlFor="link-name">{t("Name")}</Label>
          <Input
            id="link-name"
            required
            maxLength={100}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="link-phone">{t("WhatsApp with country code")}</Label>
          <Input
            id="link-phone"
            required
            placeholder={telefoneExemplo}
            pattern="\+[1-9][0-9]{7,14}"
            value={form.whatsapp_e164}
            onChange={(e) => setForm({ ...form, whatsapp_e164: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="link-message">{t("Initial message")}</Label>
          <Input
            id="link-message"
            required
            maxLength={900}
            value={form.message_template}
            onChange={(e) => setForm({ ...form, message_template: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="link-use">{t("Where it will be used")}</Label>
          <select
            id="link-use"
            className="w-full rounded-md border bg-background p-2"
            value={form.use_case}
            onChange={(e) =>
              setForm({ ...form, use_case: e.target.value as LinkInput["use_case"] })
            }
          >
            <option value="site">{t("Website")}</option>
            <option value="anuncio">{t("Ad")}</option>
            <option value="organico">{t("Organic")}</option>
          </select>
        </div>
        {(
          [
            ["utm_source", t("Campaign source")],
            ["utm_medium", t("Campaign medium")],
            ["utm_campaign", t("Campaign name")],
          ] as const
        ).map(([key, label]) => (
          <div key={key}>
            <Label htmlFor={key}>{label}</Label>
            <Input
              id={key}
              maxLength={200}
              value={form.utm[key] ?? ""}
              onChange={(e) => setForm({ ...form, utm: { ...form.utm, [key]: e.target.value } })}
            />
          </div>
        ))}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          {t("Active link")}
        </label>
        <p className="text-sm break-words">
          {t("Message preview")}:{" "}
          {mensagemComRef(form.message_template).replace("{token}", "ABC234")}
        </p>
        <div className="flex gap-2">
          <Button type="submit" disabled={pending}>
            {t(pending ? "Saving…" : "Save link")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setForm(initial);
              setVerification("");
              cleanup.current?.();
            }}
          >
            {t("New link")}
          </Button>
        </div>
      </form>
      {saved && (
        <div className="max-w-2xl space-y-4 rounded-md border p-4">
          {!saved.enabled && (
            <p role="alert">
              {t("This link is disabled and won't open WhatsApp. Turn it on and save to use it.")}
            </p>
          )}
          <p className="text-sm">{t("The codes below reflect the last saved configuration.")}</p>
          <code className="block break-all">{url}</code>
          <Button variant="outline" onClick={() => copy(url)}>
            {t("Copy link")}
          </Button>
          <h3 className="font-medium">{t("Script to install on your site")}</h3>
          <code className="block text-xs break-all">{snippet}</code>
          <Button variant="outline" onClick={() => copy(snippet)}>
            {t("Copy site script")}
          </Button>
          <p className="text-sm">
            {t(
              "Install it once before closing the head, and keep the normal WhatsApp button. Use only one script per number. The visitor needs to send the message with the code for the attribution to reach the CRM.",
            )}
          </p>
          <Label htmlFor="tracking-site">{t("Site URL")}</Label>
          <Input
            id="tracking-site"
            type="url"
            value={site}
            onChange={(e) => setSite(e.target.value)}
          />
          <Button variant="outline" onClick={verify}>
            {t("Check installation")}
          </Button>
          <p role="status" className="text-sm">
            {verification}
          </p>
          <h3 className="font-medium">{t("Google Ads final URL suffix")}</h3>
          <code className="block text-xs break-all">{SUFIXO_GOOGLE}</code>
          <Button variant="outline" onClick={() => copy(SUFIXO_GOOGLE)}>
            {t("Copy suffix")}
          </Button>
          <p className="text-sm">
            {t(
              "Turn on auto-tagging in Google Ads. The script preserves gclid, gbraid, or wbraid received on the site. UTMs alone identify the source in the CRM, but don't prove a conversion in Google.",
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("To tell accounts apart, add google_customer_id to each account's suffix and use the ten-digit customer ID. Example: &google_customer_id=1234567890.")}
          </p>
        </div>
      )}
    </section>
  );
}
