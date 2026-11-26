"use client";

import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateGoogleOAuth } from "@/app/actions/settings/updateGoogleOAuth";
import { clientSecretTemFormato } from "@/lib/agenda/google/oauth";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface Props {
  readonly clientIdSalvo: string | null;
  /**
   * WHETHER a secret is saved — never WHAT it is. Returning the value to populate
   * the field would leak it on every render, to any XSS, to the RSC payload, and …
   */
  readonly temSegredoSalvo: boolean;
  readonly atualizadoEm: string | null;
  /** The pair is in this installation's `.env` (the rollback baseline). */
  readonly temNoAmbiente: boolean;
  readonly enderecoDeRetorno: string;
}

export function FormularioDoGoogle({
  clientIdSalvo: savedClientId,
  temSegredoSalvo: hasSavedSecret,
  atualizadoEm: updatedAt,
  temNoAmbiente: hasEnvValue,
  enderecoDeRetorno: returnAddress,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [clientId, setClientId] = useState(savedClientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [saving, startTransition] = useTransition();

  // The entered secret contains a character that does not occur in a Google key
  // (quote, comma, space — a sign that credentials JSON was pasted incorrectly).
  const secretHasBadFormat = clientSecret.trim().length > 0 && !clientSecretTemFormato(clientSecret);

  const canSave =
    clientId.trim().length >= 10 &&
    !secretHasBadFormat &&
    // Without a saved secret, it is REQUIRED — saving only the client ID would leave
    // the installation with half a credential, indistinguishable from none to …
    (hasSavedSecret || clientSecret.trim().length >= 10);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Google Calendar for this installation")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("With these two pieces of information, whoever handles support can connect their personal Google calendar and see the CRM's appointments there. They apply to the whole installation — each person connects their own account afterward, on their own.")}
        </p>
      </header>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="redirect">{t("Redirect URL")}</Label>
          {/*
            The value that has to be registered in the Google console, ready to
            copy. Google compares it BYTE BY BYTE, so typing it by hand is the
            classic source of `redirect_uri_mismatch` — an error that points at
            Google and not at the divergence.
          */}
          <Input id="redirect" readOnly value={returnAddress} data-testid="google-redirect" />
          <p className="text-xs text-muted-foreground">
            Paste exactly this into &ldquo;Authorized redirect URIs&rdquo;, on the credentials screen in Google Cloud.
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="client-id">Client ID</Label>
          <Input
            id="client-id"
            data-testid="google-client-id"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            placeholder="000000000000-xxxxxxxx.apps.googleusercontent.com"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="client-secret">{t("Client secret key")}</Label>
          <Input
            id="client-secret"
            data-testid="google-client-secret"
            type="password"
            value={clientSecret}
            onChange={(e) => setClientSecret(e.target.value)}
            placeholder={hasSavedSecret ? "••••••••  (already registered)" : "GOCSPX-…"}
          />
          {secretHasBadFormat ? (
            <p data-testid="google-secret-formato-ruim" className="text-xs text-warning">
              {t("This key has quotes, commas or spaces — a sign it was pasted together with the rest of the file. Copy only the value that starts with GOCSPX-, with nothing pasted after it.")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {hasSavedSecret
                ? t("A key is already registered. Leave it blank to keep it, or enter a new one to replace it.")
                : t("It's stored encrypted and never appears on this screen again.")}
            </p>
          )}
        </div>

        {/*
          WHERE THE EFFECTIVE VALUE IS. Without this, whoever has the pair in the `.env`
          opens the screen empty and concludes there is nothing configured — and the
          precedence (database first, `.env` as baseline) stays invisible precisely for
          whoever needs to understand it when saving.
        */}
        {hasEnvValue ? (
          <p
            data-testid="google-tem-no-ambiente"
            className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          >
            {t("This installation already has credentials in the server's configuration file. What you save here takes their place; deleting what's here makes the system go back to using the ones from the file.")}
          </p>
        ) : null}

        <p className="rounded-md border border-warning/40 bg-warning-bg p-3 text-xs leading-4 text-text-muted">
          {/*
            The side effect nobody anticipates: changing the client id or the
            key invalidates the refresh tokens Google has already issued for this
            installation. Every existing connection fails with `token_expired` on the next
            cron pass and requires manual reconnection. It is Google's behavior, and
            silent if the screen does not warn about it.
          */}
          <strong className="font-semibold text-text">{t("When changing a credential already in use:")}</strong>{" "}
          {t("anyone who already connected their calendar will need to connect it again. Google invalidates old authorizations when the app changes — there's no way to avoid it, and nobody loses an appointment because of it.")}
        </p>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {updatedAt ? `Last changed on ${updatedAt}.` : t("Never configured here.")}
          </span>
          <Button
            data-testid="google-salvar"
            disabled={!canSave || saving}
            onClick={() =>
              startTransition(async () => {
                const r = await updateGoogleOAuth({
                  client_id: clientId.trim(),
                  // Empty field = "keep the saved value". Sending an empty string
                  // would fail Zod and blame someone who only wanted to …
                  ...(clientSecret.trim() ? { client_secret: clientSecret.trim() } : {}),
                });
                if (!r.ok) {
                  toast.error(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : r.error));
                  return;
                }
                toast.success(t("Google credentials saved."));
                setClientSecret("");
                router.refresh();
              })
            }
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
