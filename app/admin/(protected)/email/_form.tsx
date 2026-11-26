"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { checkSmtp, updateSmtp } from "@/app/actions/settings/smtp";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CampoEditavel, type LinhaDaInstalacao } from "@/components/admin/CampoDaInstalacao";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";
import type { SmtpSecurity } from "@/lib/email/config";
import type { Idioma } from "@/lib/i18n/idiomas";

interface Props {
  readonly host: string;
  readonly porta: number;
  readonly seguranca: SmtpSecurity;
  readonly usuario: string;
  readonly remetente: string;
  readonly nomeDoRemetente: string;
  /**
   * WHETHER a password is saved — never WHAT it is. Same discipline as `temSegredoSalvo`
   * in `/admin/google`:
   */
  readonly temSenhaSalva: boolean;
  /** Source of the values above: database, server `.env`, or nowhere. */
  readonly origem: "database" | "environment" | "none";
  /**
   * Who delivers email NOW. `resend` is not an error here: this installation
   * already sent email before this screen existed, and still does.
   */
  readonly transporte: "smtp" | "resend" | "nenhum";
  /**
   * Keys for the EXTERNAL delivery service, from the installation catalog
   * (`telaDona: "email"`).
   */
  readonly servicoExterno: readonly LinhaDaInstalacao[];
  readonly idioma: Idioma;
}

export function FormularioDeSmtp({
  host,
  porta: port,
  seguranca: security,
  usuario: username,
  remetente: senderEmail,
  nomeDoRemetente: senderName,
  temSenhaSalva: hasSavedPassword,
  origem,
  transporte: transport,
  servicoExterno: externalService,
  idioma,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [form, setForm] = useState({
    host,
    port: String(port),
    security: security,
    username: username,
    password: "",
    from_email: senderEmail,
    from_name: senderName,
  });
  const [busy, startTransition] = useTransition();
  /**
   * Text fields only. `security` has its own type and comes from `<select>` as
   * a `string`;
   */
  type TextField = Exclude<keyof typeof form, "security">;
  const set = (key: TextField, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const setSecurity = (value: string) =>
    setForm((current) => ({ ...current, security: value as SmtpSecurity }));

  const testConnection = () =>
    startTransition(async () => {
      const r = await checkSmtp();
      if (r.ok) {
        toast.success(t("Email server connected and authenticated."));
        return;
      }
      if ("error" in r) {
        toast.error(t(MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]));
        return;
      }
      // Three outcomes, three messages: "it failed" would make the operator check
      // all four things at once.
      if (r.reason === "not_configured") {
        toast.error(t("Fill in and save the server and the sender before testing."));
      } else if (r.reason === "authentication_failed") {
        toast.error(t("The server responded, but rejected the username and password."));
      } else {
        toast.error(t("We couldn't reach the server. Check the address, port, and security setting."));
      }
    });

  const save = () =>
    startTransition(async () => {
      const r = await updateSmtp(form);
      if (!r.ok) {
        toast.error(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : r.error));
        return;
      }
      toast.success(t("Email server saved."));
      set("password", "");
      router.refresh();
    });

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("Email server for this installation")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Team invites, LGPD data delivery, and deadline notices go out from here. Filling in this screen is the alternative to hiring an external sending service: email starts going out through your own server.",
          )}
        </p>
      </header>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-host">{t("Server address")}</Label>
          <Input
            id="smtp-host"
            data-testid="smtp-host"
            value={form.host}
            onChange={(e) => set("host", e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "It's usually the word smtp followed by your domain. Just the address: no smtp:// at the front and no port at the end.",
            )}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-port">{t("Port")}</Label>
          <Input
            id="smtp-port"
            data-testid="smtp-port"
            inputMode="numeric"
            value={form.port}
            onChange={(e) => set("port", e.target.value)}
            placeholder="587"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-security">{t("Security")}</Label>
          <select
            id="smtp-security"
            data-testid="smtp-security"
            className="w-full rounded-md border bg-background p-2 text-sm"
            value={form.security}
            onChange={(e) => setSecurity(e.target.value)}
          >
            <option value="starttls">{t("STARTTLS (usually port 587)")}</option>
            <option value="tls">{t("TLS/SSL (usually port 465)")}</option>
            <option value="none">{t("No encryption")}</option>
          </select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-username">{t("User")}</Label>
          <Input
            id="smtp-username"
            data-testid="smtp-username"
            value={form.username}
            onChange={(e) => set("username", e.target.value)}
            placeholder="nao-responda@seudominio.com"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-password">{t("Password")}</Label>
          <Input
            id="smtp-password"
            data-testid="smtp-password"
            type="password"
            value={form.password}
            onChange={(e) => set("password", e.target.value)}
            placeholder={hasSavedPassword ? "••••••••" : t("Email password")}
          />
          <p className="text-xs text-muted-foreground">
            {hasSavedPassword
              ? t("A password is already saved. Leave it blank to keep it, or type a new one to replace it.")
              : t("It's stored encrypted and never appears on this screen again.")}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-from-email">{t("Email that appears as the sender")}</Label>
          <Input
            id="smtp-from-email"
            data-testid="smtp-from-email"
            type="email"
            value={form.from_email}
            onChange={(e) => set("from_email", e.target.value)}
            placeholder="nao-responda@seudominio.com"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="smtp-from-name">{t("Name that appears as the sender")}</Label>
          <Input
            id="smtp-from-name"
            data-testid="smtp-from-name"
            value={form.from_name}
            onChange={(e) => set("from_name", e.target.value)}
            placeholder={t("Your company's name")}
          />
        </div>

        {/*
          Precedence stays VISIBLE. Without this, whoever filled in the `SMTP_*` in
          the server file opens the screen with the fields already filled, saves, and
          has no way to know which of the two sources started to apply.
        */}
        {origem === "environment" ? (
          <p
            data-testid="smtp-origem-ambiente"
            className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          >
            {t(
              "These values came from the server's configuration file. What you save here takes effect in its place; deleting what's here makes the system go back to using the file.",
            )}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <span data-testid="smtp-estado" className="text-xs text-muted-foreground">
            {transport === "smtp"
              ? t("In use: email is going out through this server.")
              : transport === "resend"
                ? t("Email for this installation already goes out through an external service. Filling in this screen switches delivery to your server.")
                : t("No email path configured: invites appear as a link to copy, instead of arriving in the inbox.")}
          </span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="smtp-testar"
              disabled={busy}
              onClick={testConnection}
            >
              {t("Test connection")}
            </Button>
            <Button type="button" data-testid="smtp-salvar" disabled={busy} onClick={save}>
              {busy ? t("Saving…") : t("Save")}
            </Button>
          </div>
        </div>
      </Card>

      {/*
        THE EXTERNAL SERVICE, on the same screen and after the own server.

        The order is not aesthetic: filling in the own server is the alternative to
        hiring a service, and it is what the product recommends to whoever installs on
        a VPS. Whoever already uses an external service finds its key down here,
        instead of looking for it on another screen — which was the defect DEC-009
        names.

        The fields are the SAME component as the Credentials screen, reading the same
        database row through the same server action. A second copy of the
        form is how the two screens would start to diverge.
      */}
      {externalService.length > 0 ? (
        <Card className="flex flex-col gap-2 p-4" data-testid="email-servico-externo">
          <div>
            <h2 className="text-base font-semibold">{t("External sending service")}</h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "The alternative to your own server: a service that delivers the email for you. If both are configured, your own server takes priority.",
              )}
            </p>
          </div>
          <div>
            {externalService.map((row) => (
              <CampoEditavel key={row.definicao.chave} linha={row} idioma={idioma} />
            ))}
          </div>
        </Card>
      ) : null}
    </div>
  );
}
