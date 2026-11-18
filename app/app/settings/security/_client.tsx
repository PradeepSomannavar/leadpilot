"use client";
import { useState, useTransition } from "react";
import { toast } from "sonner";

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
import { RecoveryCodesPanel } from "@/components/auth/RecoveryCodesPanel";
import { MfaEnrollModal } from "@/components/auth/MfaEnrollModal";
import { regenerateRecoveryCodes } from "@/app/actions/settings/regenerateRecoveryCodes";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";
import { signOutEverywhere } from "@/app/actions/settings/signOutEverywhere";
import { esquecerDispositivosConfiaveis } from "@/app/actions/settings/esquecerDispositivosConfiaveis";
import type { DispositivoConfiavel } from "@/lib/auth/dispositivo-confiavel";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import {
  definirExigenciaDeMfa,
  desativarMfaDaConta,
} from "@/app/actions/auth/politicaDeMfa";
import { ROTULO_DO_PAPEL } from "@/lib/auth/types";
import type { PapelMinimoDeMfa } from "@/lib/auth/politica-mfa";
import { PainelDeChamadaDeVoz } from "@/components/voice/PainelDeChamadaDeVoz";
import { useT } from "@/hooks/i18n/useT";

export function SecurityClient({
  mfaEnrolled,
  obrigatorio,
  podeExigirDaEquipe,
  papelMinimo,
  diasDeCarencia,
  dispositivos,
  semCodigos = false,
}: {
  mfaEnrolled: boolean;
  /** A política obriga esta pessoa a ter a verificação? */
  obrigatorio: boolean;
  /** Só admin muda a regra da empresa. */
  podeExigirDaEquipe: boolean;
  /** O nível mínimo EFETIVO da organização (o legado já resolvido). */
  papelMinimo: PapelMinimoDeMfa;
  /** `mfa_grace_days` atual, 0..30. */
  diasDeCarencia: number;
  /** Navegadores dispensados do código até `expires_at`. */
  dispositivos: DispositivoConfiavel[];
  /** Verificação ligada e nenhum código de recuperação por usar. */
  semCodigos?: boolean;
}) {
  const t = useT();
  const tagDeIdioma = useTagDeIdioma();
  const [esquecendo, startEsquecer] = useTransition();
  const [codes, setCodes] = useState<string[] | null>(null);
  const [gerouAgora, setGerouAgora] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [isSigningOut, startSignOut] = useTransition();
  const [ativando, setAtivando] = useState(false);
  const [mexendo, startMexer] = useTransition();
  const [confirmRegenerar, setConfirmRegenerar] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [confirmDesligarMfa, setConfirmDesligarMfa] = useState(false);
  // Os dois campos da política NÃO salvam sozinhos: com um número de dias no
  // meio, salvar a cada tecla regravaria `mfa_policy_changed_at` e reiniciaria a
  // carência de todo mundo. Salvam no botão, e só quando algo mudou.
  const [novoPapel, setNovoPapel] = useState<PapelMinimoDeMfa>(papelMinimo);
  const [novosDias, setNovosDias] = useState<number>(diasDeCarencia);

  /** Algo mudou desde que a página abriu — o único motivo para existir o botão. */
  const mudou = novoPapel !== papelMinimo || novosDias !== diasDeCarencia;

  function salvarPolitica() {
    startMexer(async () => {
      const r = await definirExigenciaDeMfa({ minRole: novoPapel, graceDays: novosDias });
      if (!r.ok) {
        toast.error(t(r.erro));
        return;
      }
      toast.success(t("The verification policy was saved."));
      window.location.reload();
    });
  }

  function handleRegenerate() {
    startTransition(async () => {
      const r = await regenerateRecoveryCodes();
      if (r.ok) {
        setCodes(r.recovery_codes);
        setGerouAgora(true);
        toast.success(t("New codes generated."));
      } else if (r.error === "mfa_required") {
        irAoDesafioDeMfa();
      } else {
        // O `error` é código (`mfa_not_enrolled`) ou a mensagem crua do banco, em inglês — a tela
        // mostrava « Erro: mfa_not_enrolled » em todo idioma.
        toast.error(
          r.error === "unauthenticated"
            ? t("Your session expired. Sign in again.")
            : r.error === "mfa_not_enrolled"
              ? t("Enable MFA before generating codes.")
              : t("I couldn't save that change right now."),
        );
      }
    });
  }

  function handleSignOutAll() {
    startSignOut(async () => {
      await signOutEverywhere();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {/* O modal é o MESMO do bloqueador de tela cheia — reusado, não copiado.
          Ele recarrega a página ao terminar, e o servidor reavalia o estado. */}
      {ativando ? <MfaEnrollModal motivo="escolha" /> : null}

      <Card className="space-y-3 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">{t("Two-step verification")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Besides the password, the system asks for a 6-digit code that only exists on your phone. It's the protection that stops a leaked password.",
              )}
            </p>
          </div>
          <span
            className={
              "shrink-0 rounded-full px-2 py-0.5 text-xs " +
              (mfaEnrolled
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "bg-muted text-muted-foreground")
            }
          >
            {mfaEnrolled ? t("Enabled") : t("Disabled")}
          </span>
        </div>

        {mfaEnrolled ? (
          <div className="space-y-2">
            {obrigatorio ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  "It is required for you in this company, so it can't be turned off here. An administrator can change this rule below.",
                )}
              </p>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled={mexendo}
                onClick={() => setConfirmDesligarMfa(true)}
              >
                {mexendo ? t("Turning off…") : t("Turn off")}
              </Button>
            )}
          </div>
        ) : (
          <Button size="sm" onClick={() => setAtivando(true)}>
            {t("Enable")}
          </Button>
        )}
      </Card>

      {podeExigirDaEquipe ? (
        <Card className="space-y-3 p-6">
          <h2 className="text-sm font-semibold">{t("Require from the team")}</h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "Choose who needs to set up two-step verification. Turn it on if your team handles client data — it's the difference between a leaked password being a scare or a breach.",
            )}
          </p>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <label className="flex flex-1 flex-col gap-1 text-sm">
              {t("Minimum level")}
              <select
                id="mfa-papel-minimo"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm max-md:min-h-11"
                value={novoPapel}
                disabled={mexendo}
                onChange={(e) => setNovoPapel(e.target.value as PapelMinimoDeMfa)}
              >
                <option value="none">{t("Don't require it from anyone")}</option>
                {(["admin", "manager", "agent", "viewer"] as const).map((p) => (
                  <option key={p} value={p}>
                    {t(ROTULO_DO_PAPEL[p])}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-sm">
              {t("Grace days")}
              <input
                id="mfa-carencia-dias"
                type="number"
                min={0}
                max={30}
                className="h-9 w-24 rounded-md border border-input bg-background px-2 text-sm max-md:min-h-11"
                value={novosDias}
                disabled={mexendo || novoPapel === "none"}
                onChange={(e) =>
                  setNovosDias(Math.min(30, Math.max(0, Number(e.target.value) || 0)))
                }
              />
            </label>

            <Button size="sm" disabled={!mudou || mexendo} onClick={salvarPolitica}>
              {mexendo ? t("Saving…") : t("Save")}
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            {t(
              "The chosen level covers that role and every role above it. Anyone who already has a second factor keeps proving it at every sign-in, whatever this choice.",
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              "The grace period runs from 0 to 30 days: during it no one is blocked, and after it the screen locks until setup. The period starts when the rule changes or when the person joins the company, whichever is later.",
            )}
          </p>
        </Card>
      ) : null}

      <Card className="space-y-3 p-6">
        <h2 className="text-sm font-semibold">{t("Recovery codes")}</h2>
        <p className="text-xs text-muted-foreground">
          {t("Use these if you lose access to your authenticator. Each code can only be used once.")}
        </p>
        {codes ? (
          <RecoveryCodesPanel codes={codes} onAcknowledge={() => setCodes(null)} />
        ) : mfaEnrolled && semCodigos && !gerouAgora ? (
          <div role="status" className="space-y-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            <p>
              {t(
                "You have no valid recovery codes: codes generated before the latest update no longer work, and each code works only once. Without them, losing your phone locks you out.",
              )}
            </p>
            <Button size="sm" disabled={isPending} onClick={() => setConfirmRegenerar(true)}>
              {isPending ? t("Generating…") : t("Generate new recovery codes")}
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            disabled={!mfaEnrolled || isPending}
            onClick={() => setConfirmRegenerar(true)}
          >
            {isPending ? t("Generating…") : t("Regenerate recovery codes")}
          </Button>
        )}
        {!mfaEnrolled && (
          <p className="text-xs text-muted-foreground">
            {t("Enable MFA before generating codes.")}
          </p>
        )}
      </Card>

      {/* Chamada de voz: a outra decisão de RISCO da organização que vive
          nesta tela. Ele mesmo decide se aparece — some quando a instalação
          não tem a feature ou quem lê não pode enxergá-la. */}
      <PainelDeChamadaDeVoz />

      {mfaEnrolled ? (
        <Card className="space-y-3 p-6">
          <h2 className="text-sm font-semibold">{t("Trusted devices")}</h2>
          <p className="text-xs text-muted-foreground">
            {t("Browsers where you checked “Trust this device”. On them, sign-in doesn't ask for the code for 30 days.")}
          </p>
          {dispositivos.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t("No trusted devices.")}</p>
          ) : (
            <>
              <ul className="divide-y rounded-md border text-xs">
                {dispositivos.map((d) => (
                  <li key={d.id} className="space-y-0.5 px-3 py-2">
                    <p className="truncate font-medium">{d.user_agent ?? t("Unknown browser")}</p>
                    <p className="text-muted-foreground">
                      {t("Trusted until")} {new Date(d.expires_at).toLocaleDateString(tagDeIdioma)}
                    </p>
                  </li>
                ))}
              </ul>
              <Button
                variant="outline"
                size="sm"
                disabled={esquecendo}
                onClick={() =>
                  startEsquecer(async () => {
                    const r = await esquecerDispositivosConfiaveis();
                    if (r.ok) toast.success(t("Devices will ask for the code again at the next sign-in."));
                  })
                }
              >
                {esquecendo ? t("Forgetting…") : t("Forget all devices")}
              </Button>
            </>
          )}
        </Card>
      ) : null}

      <Card className="space-y-3 p-6">
        <h2 className="text-sm font-semibold">{t("Active sessions")}</h2>
        <p className="text-xs text-muted-foreground">
          {t("Session listing — coming soon. For now, log out of all devices:")}
        </p>
        <Button
          variant="outline"
          disabled={isSigningOut}
          onClick={() => setConfirmSignOut(true)}
        >
          {isSigningOut ? t("Signing out…") : t("Sign out of all devices")}
        </Button>
      </Card>

      <AlertDialog open={confirmRegenerar} onOpenChange={setConfirmRegenerar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Generate new recovery codes?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("The current codes are invalidated immediately.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleRegenerate}>
              {t("Confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmSignOut} onOpenChange={setConfirmSignOut}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Sign out of all devices?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("You'll need to log in again on each of them.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleSignOutAll}>
              {t("Confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmDesligarMfa} onOpenChange={setConfirmDesligarMfa}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Turn off two-step verification?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Your account will be without this layer of protection until you turn it on again.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                startMexer(async () => {
                  const r = await desativarMfaDaConta();
                  if (!r.ok && r.provarCodigo) {
                    window.location.href = "/login/mfa?next=/app/settings/security";
                    return;
                  }
                  if (!r.ok) {
                    toast.error(t(r.erro));
                    return;
                  }
                  toast.success(t("Verification turned off."));
                  window.location.reload();
                });
              }}
            >
              {t("Turn off")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
