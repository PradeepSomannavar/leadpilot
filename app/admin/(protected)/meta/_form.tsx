"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  rotacionarVerifyTokenDaMeta,
  updateMetaApp,
  type UpdateMetaAppResult,
} from "@/app/actions/settings/updateMetaApp";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";
import { copyToClipboard } from "@/lib/clipboard";

interface Props {
  /**
   * WHETHER a key is saved — never WHAT it is, even encrypted. Same discipline as
   * `temSegredoSalvo` in `/admin/google` and `hasToken` in the official channel.
   */
  readonly temSegredoSalvo: boolean;
  /** WHETHER a token is saved. It cannot be read; it is returned only by the action that generates it. */
  readonly temTokenSalvo: boolean;
  readonly tokenGeradoEm: string | null;
  readonly atualizadoEm: string | null;
  /** The pair is in this installation's `.env` (the rollback baseline). */
  readonly temNoAmbiente: boolean;
  readonly leituraFalhou: boolean;
}

/** Minimum accepted by the action schema. Below this, Zod rejects and the screen would blame the owner. */
const MIN_KEY_LENGTH = 16;

export function FormularioDaMeta({
  temSegredoSalvo: hasSavedSecret,
  temTokenSalvo: hasSavedToken,
  tokenGeradoEm: tokenGeneratedAt,
  atualizadoEm: updatedAt,
  temNoAmbiente: hasEnvValue,
  leituraFalhou,
}: Props) {
  const t = useT();
  const router = useRouter();
  const [appSecret, setAppSecret] = useState("");
  /**
   * The freshly generated token lives ONLY here, in this tab's memory. Reloading the page
   * loses it — by design, not a defect:
   */
  const [newToken, setNewToken] = useState<string | null>(null);
  const [confirmingRotation, setConfirmingRotation] = useState(false);
  const [busy, startTransition] = useTransition();

  const canSave = appSecret.trim().length >= MIN_KEY_LENGTH;

  function motivoDaRecusa(r: Extract<UpdateMetaAppResult, { ok: false }>): string {
    if (ehRecusaDeEscrita(r.error)) return t(MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]);
    switch (r.error) {
      case "invalid_input":
        return t("The key looks incomplete. Copy it again from the Meta dashboard — it has 32 characters.");
      case "app_secret_obrigatorio":
        return t("Register the app's secret key first. Without it, the token isn't valid.");
      case "nada_para_salvar":
        return t("Nothing changed. Enter a new key to replace the current one.");
      case "leitura_do_app_falhou":
        return t("Couldn't check what's already saved, so nothing was changed. Try again in a moment.");
      default:
        // Encryption unavailable or database error: the action message says which,
        // and the server administrator needs it to act. Nothing was saved.
        return `${t("Couldn't save, and nothing was recorded.")} ${t(r.error)}`;
    }
  }

  function afterWrite(r: UpdateMetaAppResult, successMessage: string) {
    if (!r.ok) {
      toast.error(motivoDaRecusa(r));
      return;
    }
    if (r.verifyToken) setNewToken(r.verifyToken);
    toast.success(successMessage);
    router.refresh();
  }

  function save() {
    startTransition(async () => {
      const r = await updateMetaApp({ app_secret: appSecret.trim() });
      if (r.ok) setAppSecret("");
      afterWrite(r, t("Secret key saved."));
    });
  }

  function generateToken() {
    setConfirmingRotation(false);
    startTransition(async () => {
      afterWrite(await rotacionarVerifyTokenDaMeta(), t("Verification token generated."));
    });
  }

  async function copy(value: string) {
    if (await copyToClipboard(value)) toast.success(t("Copied."));
    else toast.error(t("Couldn't copy. Select the text and copy it manually."));
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("This installation's Meta Official API")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("It's with these two pieces of information that the system checks that every message received by the official number really came from Meta. They apply to the whole installation — each company connects its own number afterward, in Connections.")}
        </p>
      </header>

      {leituraFalhou ? (
        <p
          role="alert"
          className="rounded-md border border-warning/40 bg-warning-bg p-3 text-xs leading-4 text-text-muted"
        >
          {t("Couldn't read the saved configuration right now, so what appears below may not be what's currently in effect. Reload the page before changing anything.")}
        </p>
      ) : null}

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="meta-app-secret">{t("App secret key")}</Label>
          <Input
            id="meta-app-secret"
            data-testid="meta-app-secret"
            type="password"
            autoComplete="off"
            value={appSecret}
            onChange={(e) => setAppSecret(e.target.value)}
            placeholder={hasSavedSecret ? t("••••••••  (already registered)") : t("32 letters and numbers")}
          />
          <p className="text-xs text-muted-foreground">
            {hasSavedSecret
              ? t("A key is already registered. Leave it blank to keep it, or enter a new one to replace it.")
              : t("It's in the Meta dashboard, under App Settings › Basic. It's stored encrypted and never appears on this screen again.")}
          </p>
        </div>

        {hasEnvValue ? (
          <p
            data-testid="meta-tem-no-ambiente"
            className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground"
          >
            {t("This installation already has the key and the token in the server's configuration file. What you save here takes their place — and from then on, it's the token on this screen that needs to be pasted into the Meta dashboard.")}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {updatedAt
              ? `${t("Last changed on")} ${updatedAt}.`
              : t("Never configured here.")}
          </span>
          <Button data-testid="meta-salvar" disabled={!canSave || busy} onClick={save}>
            {busy ? t("Saving…") : t("Save")}
          </Button>
        </div>
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-medium">{t("Verification token")}</h2>
          <p className="text-sm text-muted-foreground" data-testid="meta-token-estado">
            {hasSavedToken && tokenGeneratedAt
              ? `${t("Generated on")} ${tokenGeneratedAt}.`
              : hasSavedToken
                ? t("A token has already been generated.")
                : t("It doesn't exist yet. It's created by the system the first time you save the secret key — nobody needs to make anything up.")}
          </p>
        </div>

        {newToken ? (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="meta-token-gerado">{t("Your verification token")}</Label>
            <div className="flex items-center gap-2">
              <Input
                id="meta-token-gerado"
                data-testid="meta-token-gerado"
                readOnly
                value={newToken}
                className="font-mono text-xs"
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button
                variant="outline"
                data-testid="meta-copiar-token"
                onClick={() => void copy(newToken)}
              >
                {t("Copy")}
              </Button>
            </div>
            <p className="rounded-md border border-warning/40 bg-warning-bg p-3 text-xs leading-4 text-text-muted">
              <strong className="font-semibold text-text">{t("Copy it now.")}</strong>{" "}
              {t("For security, it won't appear again after you leave this page. If you lose it, just generate another one here.")}
            </p>
          </div>
        ) : null}

        <p className="text-xs text-muted-foreground">
          {t("In the Meta dashboard, under WhatsApp › Configuration › Webhook, this token goes in the “Verify token” field. The other field, “Callback URL”, belongs to each number: it appears in Connections › Official API (Meta), after the number is connected. Open Connections in another tab, so you don't lose the token on this page.")}{" "}
          {/*
            Another tab on purpose: the freshly generated token lives only on this page, and
            the callback URL only in Connections. In the same tab the person loses the token
            along the way — and copying the URL afterwards overwrites the clipboard.
          */}
          <Link
            href="/app/connections?aba=oficial"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="meta-abrir-conexoes"
            className="font-medium text-foreground underline underline-offset-2"
          >
            {t("Open Connections in another tab")}
          </Link>
        </p>

        {hasSavedSecret ? (
          <div className="flex justify-end">
            <Button
              variant="outline"
              data-testid="meta-gerar-token"
              disabled={busy}
              // Without a saved token there is nothing to invalidate: generate directly.
              // With one, rotation invalidates the value pasted into Meta and asks for confirmation.
              onClick={() => (hasSavedToken ? setConfirmingRotation(true) : generateToken())}
            >
              {hasSavedToken ? t("Generate new token") : t("Generate token")}
            </Button>
          </div>
        ) : null}
      </Card>

      <AlertDialog open={confirmingRotation} onOpenChange={setConfirmingRotation}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Generate a new verification token?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("The current token stops working immediately. Messages that are already arriving will keep arriving, because they're verified using the secret key. What changes: Meta can only confirm the webhook address again after you paste the new token into its dashboard.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction data-testid="meta-confirmar-novo-token" onClick={generateToken}>
              {t("Generate new token")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
