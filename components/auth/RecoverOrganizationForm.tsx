"use client";

import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { recoverOrganization } from "@/app/actions/auth/recoverOrganization";
import { AvisoSemResposta, useEnvioComTeto } from "@/components/auth/teto-da-espera";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PlanoDoCadastro } from "@/lib/cobranca/cadastro";
import { formatCents } from "@/lib/money";

const MESSAGES: Record<string, string> = {
  validation_error: "Enter a company name with 2 to 120 characters.",
  rate_limited: "Too many attempts. Wait a few minutes before trying again.",
  invite_pending:
    "This account has a pending or invalid invite. Use the invite link or ask your admin for a new one.",
  somente_convite:
    "This installation only accepts sign-up by invite. Ask whoever administers the system for an invite.",
  provision_failed:
    "Couldn't finish setting up the organization right now. Try again or contact the installation's admin.",
  access_revoked:
    "Your access to this organization has been removed. Talk to whoever administers the company — creating a new organization won't restore access.",
  pedido_recusado:
    "Whoever administers this installation didn't approve the request. If you received an invite, use the link that arrived in your email.",
  plano_obrigatorio: "Choose a plan to create the company.",
};

export function RecoverOrganizationForm({
  nomeSugerido: nameSuggested,
  comAprovacao: withApproval = false,
  planos: plans = [],
  planoInicial: planInitial,
}: {
  nomeSugerido?: string;
  comAprovacao?: boolean;
  planos?: readonly PlanoDoCadastro[];
  planoInicial?: string;
}) {
  const t = useT();
  const [name, setName] = useState(nameSuggested ?? "");
  const [plan, setPlan] = useState(planInitial ?? "");
  const [error, setError] = useState<string | null>(null);
  const { pendente: isPending, semResposta: withoutResponse, enviar: send } = useEnvioComTeto();

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    void send(
      () => recoverOrganization(name, plan || undefined),
      (result) => {
        if (!result.ok) setError(t(MESSAGES[result.error] ?? MESSAGES.provision_failed!));
      },
    );
  }

  return (
    <form method="post" className="space-y-4" onSubmit={submit} noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="recovery-org-name">{t("Company name")}</Label>
        <Input
          id="recovery-org-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          autoComplete="organization"
          autoFocus
          disabled={isPending}
          aria-invalid={Boolean(error)}
        />
      </div>
      {plans.length > 0 && (
        <div className="space-y-1.5">
          <Label htmlFor="recovery-plano">{t("Plan")}</Label>
          <select
            id="recovery-plano"
            className="h-10 w-full rounded-md border bg-background px-3 text-sm"
            value={plan}
            onChange={(event) => setPlan(event.target.value)}
            disabled={isPending}
          >
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome} — {formatCents(p.preco_cents, p.moeda)} / {p.intervalo === "ano" ? t("year") : t("month")}
                {p.trial_dias > 0 ? ` · ${p.trial_dias} ${t("trial days")}` : ` · ${t("no trial period")}`}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {withoutResponse && <AvisoSemResposta />}
      <Button className="w-full" type="submit" disabled={isPending || name.trim().length < 2}>
        {isPending
          ? t("Setting up your environment…")
          : withApproval
            ? t("Send request")
            : t("Continue to onboarding")}
      </Button>
    </form>
  );
}
