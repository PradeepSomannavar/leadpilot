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
  signupComConviteSchema,
  type SignupInput,
  type SignupComConviteInput,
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

/**
 * Convite em curso: a conta está sendo criada para ACEITAR um convite, não para
 * abrir uma empresa. Muda duas coisas na tela — some o campo "Nome da empresa"
 * (a empresa já existe; pedir seria mandar a pessoa batizar a organização de
 * outra gente) e o e-mail fica travado no do convite.
 */
export interface ConviteDoSignup {
  token: string;
  email: string;
}

export function SignupForm({
  convite,
  planos = [],
  planoInicial,
}: {
  convite?: ConviteDoSignup;
  planos?: readonly PlanoDoCadastro[];
  /** O plano padrão quando ele é oferecido — "sem mexer, vale o padrão" —, senão o primeiro. */
  planoInicial?: string;
}) {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const { pendente: isPending, semResposta, enviar } = useEnvioComTeto();
  const [serverError, setServerError] = useState<string | null>(null);
  const [contaExistente, setContaExistente] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordConfirm, setShowPasswordConfirm] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
  } = useForm<SignupInput & { full_name: string }>({
    // O formulário tem UM tipo e DOIS contratos, e agora os dois contratos têm
    // um campo que o outro não tem: `org_name` só no caminho de quem abre
    // empresa, `full_name` só no de quem foi convidado. O resolver troca; o
    // tipo do form é a união larga dos dois, e cada campo só é renderizado —
    // e só é enviado — no modo a que pertence. O `as unknown as` existe porque
    // os dois contratos deixaram de se sobrepor o bastante para o TypeScript
    // aceitar a conversão direta.
    resolver: (convite
      ? zodResolver(signupComConviteSchema)
      : zodResolver(signupSchema)) as unknown as Resolver<SignupInput & { full_name: string }>,
    defaultValues: {
      full_name: "",
      org_name: "",
      cobranca_plan_id: planoInicial,
      email: convite?.email ?? "",
      password: "",
      password_confirm: "",
    },
  });
  const password = useWatch({ control, name: "password" });
  const planoSelecionadoId = useWatch({ control, name: "cobranca_plan_id" });
  const planoSelecionado = planos.find((plano) => plano.id === planoSelecionadoId);

  const onSubmit = (values: SignupInput & { full_name: string }) => {
    setServerError(null);
    // No modo convite o e-mail do formulário é readonly, e readonly no
    // cliente não vale nada: quem confere de novo é o servidor.
    const entrada: SignupInput | SignupComConviteInput = convite
      ? {
          full_name: values.full_name,
          email: convite.email,
          password: values.password,
          password_confirm: values.password_confirm,
        }
      : { ...values, continuar_pagamento: planoSelecionado?.trial_dias === 0 };
    // O idioma desta tela e o fuso do navegador: a empresa nasce com eles
    // quando o e-mail for confirmado (`lib/auth/perfil-da-empresa-nova.ts`).
    void enviar(() => signUp(entrada, convite?.token, { idioma, fuso: fusoDoNavegador() }), (res) => {
      if (res.ok) {
        /**
         * ⚠️ O PROVEDOR JÁ DEIXOU A PESSOA ENTRAR — não existe e-mail para ela
         * esperar. Acontece quando "Confirm email" está desligado no provedor
         * de auth, que é uma escolha do operador da instalação e não um defeito
         * dele; o defeito é a tela abaixo, que manda "abra o e-mail e clique no
         * link" para quem já está autenticado. Sem este desvio a pessoa fica
         * parada nessa instrução para sempre: logada, sem organização, e sem
         * motivo nenhum para descobrir sozinha que a saída existe em
         * `/get-started`. Medido com um cliente real travado — achado de
         * @KIRAzinx566.
         *
         * O destino separa as duas naturezas de cadastro, com o dado que esta
         * tela já tem em mãos: quem veio de um convite vai ACEITAR o convite
         * (dar organização própria a essa pessoa é o erro que
         * `decidirConviteDoSignup` existe para evitar); quem se cadastrou por
         * conta própria vai à recuperação, que é o caminho auditado e com teto
         * de tentativas — e não uma segunda porta de provisionamento.
         */
        if (res.sessao_ativa) {
          router.replace(convite ? `/team/accept-invite/${convite.token}` : "/get-started");
          return;
        }
        setSentTo(values.email);
        return;
      }
      if (res.error === "rate_limited") {
        setServerError(t("Too many attempts. Wait a few minutes."));
      } else if (res.error === "validation_error") {
        // As recusas do plano dizem o que fazer: "confira os campos" não diz.
        const recusaDoPlano = (res.details?.cobranca_plan_id as string[] | undefined)?.[0];
        setServerError(
          t(
            recusaDoPlano === "plano_indisponivel"
              ? "That plan is no longer available. Reload the page and choose another one."
              : recusaDoPlano === "plano_obrigatorio"
                ? "We couldn't load the plans right now. Reload the page and choose a plan."
                : "Invalid data. Check the fields.",
          ),
        );
      } else if (res.error === "conta_ja_existe" && convite) {
        // Ramo próprio porque o `else` mandava "Tente novamente" — e tentar de
        // novo nunca funciona quando a conta já existe. Em vez da mensagem,
        // a SAÍDA: entrar levando o convite pendurado, para cair no aceite e
        // não na tela inicial (que, para quem foi revogado, é a tela de acesso
        // revogado, com um botão Sair e mais nada).
        setContaExistente(true);
      } else if (res.error === "somente_convite") {
        // Ramo próprio porque o `else` diria "Tente novamente", e aqui tentar
        // de novo nunca vai funcionar — é política, não falha transitória.
        setServerError(
          t(
            "This installation only accepts sign-up by invite. If you were invited, use the link that arrived in your email.",
          ),
        );
      } else if (res.error === "email_indisponivel") {
        // Sem "Tente novamente": o e-mail de confirmação não sai enquanto a
        // instalação não tiver e-mail configurado, e só quem administra resolve.
        setServerError(
          t(
            convite
              ? "We couldn't send the confirmation email, because email sending isn't configured on this installation. Trying again won't fix it: let the person who invited you know."
              : "We couldn't send the confirmation email, because email sending isn't configured on this installation. Trying again won't fix it: let whoever administers the system know.",
          ),
        );
      } else {
        setServerError(t("Couldn't create the account. Please try again."));
      }
    });
  };

  if (contaExistente && convite) {
    const destino = `/login?next=${encodeURIComponent(`/team/accept-invite/${convite.token}`)}`;
    return (
      <div className="space-y-4 rounded-md border bg-muted/40 px-4 py-6 text-center" role="status">
        <p className="text-sm font-medium">{t("You already have an account with this email")}</p>
        <p className="text-sm text-muted-foreground">
          {t("Log in with it to accept the invite — there's no need to create another one.")}
        </p>
        <Button asChild className="w-full">
          <Link href={destino}>{t("Log in and accept the invite")}</Link>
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
          {!convite && planoSelecionado?.trial_dias === 0 && (
            <> {t("Your plan is saved. After confirmation, continue to payment.")}</>
          )}
        </p>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      {/*
        Só no modo CONVITE. Quem abre a própria empresa dá o nome no onboarding;
        quem é convidado pula o onboarding e ficava sem nome para sempre —
        aparecendo como um pedaço do identificador interno em toda tela que o
        nomeia (medido no diálogo de transferir conversa, em produção).
      */}
      {convite && (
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
      {!convite && (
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
      {!convite && planos.length > 0 && (
        <div className="space-y-1.5">
          <Label htmlFor="cobranca_plan_id">{t("Plan")}</Label>
          <select id="cobranca_plan_id" className="h-10 w-full rounded-md border bg-background px-3 text-sm" {...register("cobranca_plan_id")}>
            {planos.map((plano) => (
              <option key={plano.id} value={plano.id}>
                {plano.nome} — {formatCents(plano.preco_cents, plano.moeda)} / {plano.intervalo === "ano" ? t("year") : t("month")}
                {plano.trial_dias > 0 ? ` · ${plano.trial_dias} ${t("trial days")}` : ` · ${t("no trial period")}`}
              </option>
            ))}
          </select>
          {planoSelecionado && (
            <div data-plan-context role="status" aria-live="polite" className="rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="text-xs text-muted-foreground">{t("Selected plan")}</p>
              <p className="mt-1 font-semibold">{planoSelecionado.nome}</p>
              <p className="mt-1 text-muted-foreground">
                {formatCents(planoSelecionado.preco_cents, planoSelecionado.moeda)}
                {planoSelecionado.intervalo === "ano" ? " / " + t("year") + " · " + t("annual payment upfront") : " / " + t("month")}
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
          // O convite vale para UM endereço. Deixar editável convidaria a
          // trocar e receber "email_divergente" depois de preencher tudo.
          readOnly={Boolean(convite)}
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
            {/* Nome em sr-only, não aria-label: getByLabel(/senha/i) casa aria-label e acharia o botão junto do campo. */}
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
      {semResposta && <AvisoSemResposta />}
      <Button type="submit" className="w-full" disabled={isPending}>
        {isPending ? t("Creating account...") : t(!convite && planoSelecionado?.trial_dias === 0 ? "Create account and continue to payment" : "Create account")}
      </Button>
    </form>
  );
}
