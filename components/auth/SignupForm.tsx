"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { fusoDoNavegador } from "@/lib/tempo/fuso-do-navegador";
import {
  signupSchema,
  signupWithInvitationSchema,
  type SignupInput,
  type SignupWithInvitationInput,
} from "@/lib/auth/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signUp } from "@/app/actions/auth/signUp";
import { Eye, EyeSlash } from "@/lib/ui/icons";
import { PasswordStrength } from "@/components/auth/PasswordStrength";
import { AvisoSemResposta, useEnvioComTeto } from "@/components/auth/teto-da-espera";
import type { PlanoDoCadastro } from "@/lib/cobranca/cadastro";
import { formatCents } from "@/lib/money";

export interface ConviteDoSignup {
  token: string;
  email: string;
}

export function SignupForm({
  convite: invitation,
  planos: plans = [],
  planoInicial: planInitial,
}: {
  convite?: ConviteDoSignup;
  planos?: readonly PlanoDoCadastro[];
  planoInicial?: string;
}) {
  const t = useT();
  const language = useIdioma();
  const router = useRouter();
  const { pendente: isPending, semResposta: withoutResponse, enviar: send } = useEnvioComTeto();
  const [serverError, setServerError] = useState<string | null>(null);
  const [accountExisting, setAccountExisting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<SignupInput & { full_name: string }>({
    resolver: (invitation
      ? zodResolver(signupWithInvitationSchema)
      : zodResolver(signupSchema)) as unknown as Resolver<SignupInput & { full_name: string }>,
    defaultValues: {
      full_name: "",
      org_name: "",
      cobranca_plan_id: planInitial,
      email: invitation?.email ?? "",
      password: "",
      password_confirm: "",
    },
  });
  const password = useWatch({ control, name: "password" });
  const planSelectedId = useWatch({ control, name: "cobranca_plan_id" });
  const planSelected = plans.find((plan) => plan.id === planSelectedId);

  const onSubmit = (values: SignupInput & { full_name: string }) => {
    setServerError(null);
    const entry: SignupInput | SignupWithInvitationInput = invitation
      ? {
          full_name: values.full_name,
          email: invitation.email,
          password: values.password,
          password_confirm: values.password_confirm,
        }
      : { ...values, continuar_pagamento: planSelected?.trial_dias === 0 };
    void send(() => signUp(entry, invitation?.token, { idioma: language, fuso: fusoDoNavegador() }), (res) => {
      if (res.ok) {
        if (res.sessao_ativa) {
          router.replace(invitation ? `/team/accept-invite/${invitation.token}` : "/get-started");
          return;
        }
        setSentTo(values.email);
        return;
      }
      if (res.error === "rate_limited") {
        setServerError(t("Too many attempts. Wait a few minutes."));
      } else if (res.error === "validation_error") {
        const rejectionOfPlan = (res.details?.cobranca_plan_id as string[] | undefined)?.[0];
        setServerError(
          t(
            rejectionOfPlan === "plano_indisponivel"
              ? "That plan is no longer available. Reload the page and choose another one."
              : rejectionOfPlan === "plano_obrigatorio"
                ? "We couldn't load the plans right now. Reload the page and choose a plan."
                : "Invalid data. Check the fields.",
          ),
        );
      } else if (res.error === "conta_ja_existe" && invitation) {
        setAccountExisting(true);
      } else if (res.error === "somente_convite") {
        setServerError(
          t(
            "This installation only accepts sign-up by invite. If you were invited, use the link that arrived in your email.",
          ),
        );
      } else if (res.error === "email_indisponivel") {
        setServerError(
          t(
            invitation
              ? "We couldn't send the confirmation email, because email sending isn't configured on this installation. Trying again won't fix it: let the person who invited you know."
              : "We couldn't send the confirmation email, because email sending isn't configured on this installation. Trying again won't fix it: let whoever administers the system know.",
          ),
        );
      } else {
        setServerError(t("Couldn't create the account. Please try again."));
      }
    });
  };

  if (accountExisting && invitation) {
    const destination = `/login?next=${encodeURIComponent(`/team/accept-invite/${invitation.token}`)}`;
    return (
      <div className="space-y-4 rounded-md border bg-muted/40 px-4 py-6 text-center" role="status">
        <p className="text-sm font-medium">{t("You already have an account with this email")}</p>
        <p className="text-sm text-muted-foreground">
          {t("Log in with it to accept the invite — there's no need to create another one.")}
        </p>
        <Button asChild className="w-full">
          <Link href={destination}>{t("Log in and accept the invite")}</Link>
        </Button>
      </div>
    );
  }

  if (sentTo) {
    return (
      <div className="space-y-2 rounded-md border bg-muted/40 px-4 py-6 text-center" role="status">
        <p className="text-sm font-medium">{t("Confirm your email")}</p>
        <p className="text-sm text-muted-foreground">
          {t("We sent a confirmation link to")} <strong>{sentTo}</strong>.{" "}
          {t("Open the email and click the link to activate your account.")}
          {!invitation && planSelected?.trial_dias === 0 && (
            <> {t("Your plan is saved. After confirmation, continue to payment.")}</>
          )}
        </p>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      {invitation && (
        <div className="space-y-1.5">
          <Label htmlFor="full_name">{t("Your name")}</Label>
          <Input
            id="full_name"
            type="text"
            autoComplete="name"
            autoFocus
            aria-invalid={errors.full_name ? true : undefined}
            {...register("full_name")}
          />
          {errors.full_name && (
            <p className="text-xs text-destructive">{t(errors.full_name.message ?? "")}</p>
          )}
        </div>
      )}
      {!invitation && (
        <div className="space-y-1.5">
          <Label htmlFor="org_name">{t("Company name")}</Label>
          <Input
            id="org_name"
            type="text"
            autoComplete="organization"
            autoFocus
            aria-invalid={errors.org_name ? true : undefined}
            {...register("org_name")}
          />
          {errors.org_name && (
            <p className="text-xs text-destructive">{t(errors.org_name.message ?? "")}</p>
          )}
        </div>
      )}
      {!invitation && plans.length > 0 && (
        <div className="space-y-1.5">
          <Label htmlFor="cobranca_plan_id">{t("Plan")}</Label>
          <select id="cobranca_plan_id" className="h-10 w-full rounded-md border bg-background px-3 text-sm" {...register("cobranca_plan_id")}>
            {plans.map((planLocal) => (
              <option key={planLocal.id} value={planLocal.id}>
                {planLocal.nome} — {formatCents(planLocal.preco_cents, planLocal.moeda)} / {planLocal.intervalo === "ano" ? t("year") : t("month")}
                {planLocal.trial_dias > 0 ? ` · ${planLocal.trial_dias} ${t("trial days")}` : ` · ${t("no trial period")}`}
              </option>
            ))}
          </select>
          {planSelected && (
            <div data-plan-context role="status" aria-live="polite" className="rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="text-xs text-muted-foreground">{t("Selected plan")}</p>
              <p className="mt-1 font-semibold">{planSelected.nome}</p>
              <p className="mt-1 text-muted-foreground">
                {formatCents(planSelected.preco_cents, planSelected.moeda)}
                {planSelected.intervalo === "ano" ? " / " + t("year") + " · " + t("annual payment upfront") : " / " + t("month")}
              </p>
            </div>
          )}
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="email">{t("Email")}</Label>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          readOnly={Boolean(invitation)}
          aria-invalid={errors.email ? true : undefined}
          {...register("email")}
        />
        {errors.email && (
          <p className="text-xs text-destructive">{t(errors.email.message ?? "")}</p>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">{t("Password")}</Label>
        <div className="relative">
          <Input
            id="password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            className="pr-12"
            aria-invalid={errors.password ? true : undefined}
            {...register("password")}
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:outline-hidden focus-visible:ring-inset"
            aria-pressed={showPassword}
            onClick={() => setShowPassword((visible) => !visible)}
          >
            <span className="sr-only">{t(showPassword ? "Hide password" : "Show password")}</span>
            {showPassword ? <EyeSlash size={20} aria-hidden /> : <Eye size={20} aria-hidden />}
          </button>
        </div>
        {errors.password && (
          <p className="text-xs text-destructive">{t(errors.password.message ?? "")}</p>
        )}
        <PasswordStrength password={password} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password_confirm">{t("Confirm password")}</Label>
        <div className="relative">
          <Input
            id="password_confirm"
            type={showPasswordConfirm ? "text" : "password"}
            autoComplete="new-password"
            className="pr-12"
            aria-invalid={errors.password_confirm ? true : undefined}
            {...register("password_confirm")}
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:outline-hidden focus-visible:ring-inset"
            aria-pressed={showPasswordConfirm}
            onClick={() => setShowPasswordConfirm((visible) => !visible)}
          >
            <span className="sr-only">
              {t(
                showPasswordConfirm
                  ? "Hide password confirmation"
                  : "Show password confirmation",
              )}
            </span>
            {showPasswordConfirm ? (
              <EyeSlash size={20} aria-hidden />
            ) : (
              <Eye size={20} aria-hidden />
            )}
          </button>
        </div>
        {errors.password_confirm && (
          <p className="text-xs text-destructive">{t(errors.password_confirm.message ?? "")}</p>
        )}
      </div>
      {serverError && (
        <div
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {serverError}
        </div>
      )}
      {withoutResponse && <AvisoSemResposta />}
      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? t("Creating account...") : t(!invitation && planSelected?.trial_dias === 0 ? "Create account and continue to payment" : "Create account")}
      </Button>
    </form>
  );
}
