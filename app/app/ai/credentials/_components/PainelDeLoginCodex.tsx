"use client";

import { useState, useTransition } from "react";

import {
  conectarLoginCodex,
  desconectarLoginCodexAgora,
} from "@/app/actions/settings/conectarLoginCodex";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";
import {
  MENSAGEM_DA_RECUSA_DE_ESCRITA,
  ehRecusaDeEscrita,
} from "@/lib/auth/recusa-de-escrita-de-admin";

/**
 * The SIWC panel: sign-in link, paste field, notice, and account status
 * for the current organization.
 */
export function PainelDeLoginCodex({
  url,
  codeVerifier,
  conectado: connected,
  validada: validated,
  siwcAutorizado: siwcAuthorized,
}: {
  url: string;
  codeVerifier: string;
  /** Whether this organization has a login row, filtered by module on the server. */
  conectado: boolean;
  /** `validated_at` is set after token exchange or refresh verifies the login. */
  validada: boolean;
  /** Whether the saved credential grants the SIWC scopes for subscription use. */
  siwcAutorizado: boolean;
}) {
  const t = useT();
  const [codigo, setCodigo] = useState("");
  const [validationError, setError] = useState<string | null>(null);
  const [justConnected, setJustConnected] = useState(false);
  const [pending, startTransition] = useTransition();

  /** Messages for action failures, written for the VPS operator. */
  const OUR_MESSAGES: Record<string, string> = {
    invalid_input:
      "The pasted code doesn't look like a code. Paste the whole address the browser showed.",
    troca_recusada:
      "OpenAI rejected the code. It's single-use: generate the link again and paste the new code.",
    plano_nao_autorizado:
      "This account didn't grant the scopes needed to use models through the subscription. Generate a new link, authorize access and connect again.",
    identidade_invalida:
      "Couldn't validate the identity returned by OpenAI. Generate a new link and try connecting again.",
    conta_diferente:
      "This company is already linked to another ChatGPT account. Disconnect the current account before linking a different one.",
    registro_incompleto:
      "OpenAI didn't finish registering this installation. Reload the screen and try again.",
    host_siwc:
      "Couldn't register this installation's identifier. Try again and, if it persists, ask the installation administrator to check the database.",
    cifragem:
      "This server doesn't have the encryption key (AI_CRED_AES_KEY) configured, so the login can't be stored.",
    banco: "The database rejected the save. Try again in a moment.",
    modulo_desligado:
      "The feature is off in this installation. Only whoever manages the installation can turn it on, in Optional features.",
    forbidden_role: "Only this company's administrator can connect the account.",
    forbidden_tenant: "You don't have an active company to save this account to.",
    unauthenticated: "Session expired. Sign in again.",
    somente_leitura: "Read-only or closed follow-up.",
    retorno_sem_estado:
      "Paste the whole address from the browser bar (it starts with http://127.0.0.1:1455/auth/callback), not just the code.",
    estado_invalido:
      "This address didn't come from this screen's link, opened by you in this company — or the link expired (it's valid for 10 minutes and only once). Reload the page, open the link again and paste the new address.",
  };

  function connect() {
    setError(null);
    const limpo = codigo.trim();
    startTransition(async () => {
      const r = await conectarLoginCodex({ codigo: limpo, codeVerifier });
      if (r.ok) {
        setJustConnected(true);
        setCodigo("");
        return;
      }
      if (r.error === "mfa_required") return irAoDesafioDeMfa();
      setError(
        t(
          ehRecusaDeEscrita(r.error)
            ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]
            : (OUR_MESSAGES[r.error] ?? "We couldn't connect. Try again in a moment."),
        ),
      );
    });
  }

  function disconnect() {
    setError(null);
    startTransition(async () => {
      const r = await desconectarLoginCodexAgora();
      if (r.ok) {
        setJustConnected(false);
        return;
      }
      if (r.error === "mfa_required") return irAoDesafioDeMfa();
      setError(t(OUR_MESSAGES[r.error] ?? "We couldn't disconnect. Try again in a moment."));
    });
  }

  const alreadyConnected = (connected && !justConnected) || justConnected;

  return (
    <Card data-testid="painel-login-codex">
      <CardHeader>
        <CardTitle>{t("Connect the ChatGPT subscription")}</CardTitle>
        <CardDescription>
          {t(
            "Each company connects its own ChatGPT account. Open the link and sign in with the account that has the subscription. At the end, the browser goes to http://127.0.0.1:1455/auth/callback, which may not open — that's expected. Copy that whole address from the browser bar and paste it here.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="codex-link" className="text-base">
            {t("Access link")}
          </Label>
          <Input id="codex-link" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
        </div>

        <div className="flex items-end gap-3">
          <div className="flex-1 space-y-1">
            <Label htmlFor="codex-codigo" className="text-base">
              {t("Address where the browser stopped")}
            </Label>
            <Input
              id="codex-codigo"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              disabled={pending}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <Button onClick={connect} disabled={pending || codigo.trim() === ""}>
            {t("Connect")}
          </Button>
        </div>

        <div
          className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4 text-sm"
          data-testid="aviso-login-codex"
        >
          <p className="font-medium">{t("Before turning on")}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              {t(
                "Authorization uses Sign in with ChatGPT for self-hosted apps. Access depends on the subscription's terms and usage limits and may change according to OpenAI's rules.",
              )}
            </li>
            <li>
              {t(
                "This feature is off by default; only whoever manages the installation can turn it on, in Optional features. When on, each company connects its own account here.",
              )}
            </li>
            <li>
              {t(
                "The subscription is personal and has limits per usage window. Don't share this account across organizations or try to get around the limits.",
              )}
            </li>
            <li>
              {t(
                "For high-volume customer support, prefer the organization's own API key. If configured, it can serve as a fallback when the subscription hits limits or fails.",
              )}
            </li>
          </ul>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-lg border p-4 text-sm">
          <p data-testid="estado-login-codex">
            {alreadyConnected && !siwcAuthorized && !justConnected
              ? t("There's a previous saved login, but it hasn't authorized use of the ChatGPT plan yet. Connect again through this link to list models and use the subscription.")
              : alreadyConnected
              ? t(
                  "Account connected in this company, stored encrypted. The system renews the token before it expires — within the 8-day window, and also when the system wakes up.",
                )
              : t("No account connected in this company yet.")}
            {alreadyConnected && !validated && !justConnected
              ? ` ${t("No validation recorded yet: generate the link again and reconnect.")}`
              : ""}
          </p>
          {alreadyConnected && (
            <Button variant="outline" onClick={disconnect} disabled={pending}>
              {t("Disconnect")}
            </Button>
          )}
        </div>

        {justConnected && (
          <p className="text-sm text-muted-foreground" role="status">
            {t(
              "Login stored encrypted in this company. The agent can use the subscription within its limits; if there's an eligible failure and a fallback is configured, it uses this organization's API key.",
            )}
          </p>
        )}
        {validationError && (
          <p className="text-sm text-destructive" role="alert">
            {validationError}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
