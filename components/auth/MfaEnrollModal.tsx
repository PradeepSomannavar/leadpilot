"use client";

import { useEffect, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";
import { TOTPInput } from "@/components/auth/TOTPInput";
import { RecoveryCodesPanel } from "@/components/auth/RecoveryCodesPanel";
import { enrollMfa } from "@/app/actions/auth/enrollMfa";
import { confirmMfaEnroll } from "@/app/actions/auth/confirmMfaEnroll";
import { AvisoSemResposta, useEnvioComTeto } from "@/components/auth/teto-da-espera";

type Step = "intro" | "scan" | "codes";

interface EnrollState {
  factor_id: string;
  qr_data_url: string;
  uri: string;
  secret: string;
}

/**
 * Three-step MFA enrollment:
 *  1. Intro / start
 *  2. QR scan + 6-digit code verification
 *  3. Recovery codes display + acknowledgement
 *
 * On completion, reloads the page so the parent layout re-evaluates the gate.
 */
export function MfaEnrollModal({ motivo = "obrigatorio" }: { motivo?: "obrigatorio" | "escolha" } = {}) {
  const t = useT();
  const [step, setStep] = useState<Step>("intro");
  const [enrollState, setEnrollState] = useState<EnrollState | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const { pendente: isPending, semResposta, enviar } = useEnvioComTeto();

  // Auto-start enrollment when entering scan step.
  useEffect(() => {
    if (step !== "scan" || enrollState) return;
    void enviar(
      () => enrollMfa(),
      (res) => {
        if (!res.ok) {
          // O `message` é o texto cru do GoTrue, em inglês (« A factor with the friendly name … already
          // exists ») — a tela o mostrava em todo idioma. Fica a frase do produto; o motivo segue no retorno da action.
          setError(t("Couldn't start the setup."));
          setStep("intro");
          return;
        }
        setEnrollState({
          factor_id: res.factor_id,
          qr_data_url: res.qr_data_url,
          uri: res.uri,
          secret: res.secret,
        });
      },
      // Sem resposta, volta ao começo, como no ramo `!res.ok`: o passo do QR
      // ficaria em "Gerando QR code..." sem nada para clicar.
      () => setStep("intro"),
    );
  }, [step, enrollState, t, enviar]);

  const submitCode = (codeArg?: string) => {
    if (!enrollState) return;
    const finalCode = codeArg ?? code;
    if (finalCode.length !== 6) return;
    setError(null);
    void enviar(
      () => confirmMfaEnroll(finalCode, enrollState.factor_id),
      (res) => {
        if (!res.ok) {
          if (res.error === "verify_failed" || res.error === "invalid_code") {
            setError(t("Invalid code. Try again."));
          } else {
            setError(t("Couldn't confirm. Please try again."));
          }
          setCode("");
          return;
        }
        setRecoveryCodes(res.recovery_codes);
        setStep("codes");
      },
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mfa-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="w-full max-w-md rounded-lg border border-border bg-background p-6 shadow-xl">
        {step === "intro" && (
          <div className="space-y-4">
            <div>
              <h2 id="mfa-title" className="text-xl font-semibold">
                {t("Set up two-factor verification")}
              </h2>
              {/*
                ⚠️ O MESMO MODAL ATENDE DOIS MOMENTOS OPOSTOS. Ele nasceu dentro
                do bloqueador de tela cheia, onde "sua conta exige" era verdade;
                reusá-lo no botão "Ativar" de Configurações fazia a tela afirmar
                uma obrigação que não existe — a pessoa está ligando a proteção
                por vontade própria. E "2FA" é jargão: o resto do produto diz
                "verificação em duas etapas".
              */}
              <p className="mt-1 text-sm text-muted-foreground">
                {motivo === "obrigatorio"
                  ? t("This company requires two-factor verification for administrators. ")
                  : t("At every login, in addition to the password, the system will ask for a 6-digit code. ")}
                {t(
                  "Use an authenticator app (Google Authenticator, 1Password, Authy, Bitwarden) to generate the codes.",
                )}
              </p>
            </div>
            {error && (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </div>
            )}
            {semResposta && <AvisoSemResposta />}
            <Button
              type="button"
              className="w-full"
              onClick={() => {
                setError(null);
                setStep("scan");
              }}
              disabled={isPending}
            >
              {t("Start setup")}
            </Button>
          </div>
        )}

        {step === "scan" && (
          <div className="space-y-5">
            <div>
              <h2 id="mfa-title" className="text-xl font-semibold">
                {t("Scan the QR code")}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("Open your authenticator app, add a new account, and enter the 6-digit code below.")}
              </p>
            </div>

            {!enrollState ? (
              <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
                {t("Generating QR code...")}
              </div>
            ) : (
              <>
                <div className="flex justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element -- inline data URL, no benefit from next/image optimization */}
                  <img
                    src={enrollState.qr_data_url}
                    alt={t("QR code to set up authenticator")}
                    width={240}
                    height={240}
                    className="rounded-md border border-border bg-white p-2"
                  />
                </div>
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">
                    {t("Can't scan? Enter the code manually")}
                  </summary>
                  <code className="mt-2 block break-all rounded-md bg-muted p-2 font-mono">
                    {enrollState.secret}
                  </code>
                </details>

                <div className="space-y-3">
                  <p className="text-center text-sm font-medium">
                    {t("Enter the 6-digit code")}
                  </p>
                  <TOTPInput
                    value={code}
                    onChange={setCode}
                    onComplete={(c) => submitCode(c)}
                    disabled={isPending}
                    autoFocus
                    hasError={!!error}
                  />
                  {error && (
                    <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-center text-sm text-destructive">
                      {error}
                    </div>
                  )}
                  {semResposta && <AvisoSemResposta />}
                  <Button
                    type="button"
                    className="w-full"
                    disabled={isPending || code.length !== 6}
                    onClick={() => submitCode()}
                  >
                    {isPending ? t("Verifying...") : t("Confirm")}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}

        {step === "codes" && recoveryCodes && (
          <div className="space-y-4">
            <div>
              <h2 id="mfa-title" className="text-xl font-semibold">
                {t("Recovery codes")}
              </h2>
            </div>
            <RecoveryCodesPanel
              codes={recoveryCodes}
              onAcknowledge={() => {
                window.location.reload();
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
