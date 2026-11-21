import Link from "next/link";

import { EntrarComGoogle } from "@/components/auth/EntrarComGoogle";
import { SignupForm } from "@/components/auth/SignupForm";
import { Button } from "@/components/ui/button";
import { marcaDaSaida } from "@/lib/branding/saida";
import { verifyInviteToken } from "@/lib/auth/invite-token";
import { modoDeCadastro } from "@/lib/auth/politica-de-cadastro";
import { createClient } from "@/lib/supabase/server";
import { idiomaDoVisitante } from "@/lib/i18n/idiomaAnonimo";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { lerCadastroNaTela, planoInicialDoSeletor, planosNaMoedaDoLink } from "@/lib/cobranca/cadastro";
import { selecionarPlanoDoLink } from "@/lib/cobranca/selecao-do-link";
import { tituloDaTelaPublica } from "@/lib/i18n/titulo-da-tela-publica";

// The browser tab uses the visitor's language, just like the page body (`lib/i18n/titulo-da-tela-publica.ts`).
export const generateMetadata = () => tituloDaTelaPublica((t) => t("Create account"));

/**
 * Accepts `?invite=<token>`: this is the path for someone who was invited and does not yet have
 * an account.
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; plano?: string | string[]; moeda?: string | string[] }>;
}) {
  const { invite, plano: plan, moeda: currency } = await searchParams;
  const payload = invite ? verifyInviteToken(invite) : null;
  const invitation = invite && payload ? { token: invite, email: payload.email } : undefined;
  const isInvitationExpired = Boolean(invite) && !payload;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const locale = await idiomaDoVisitante(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );
  const t = (text: string) => traduzir(text, locale);
  // The brand name comes from the resolver that READS THE DATABASE (`marcaDaSaida`):
  const brand = await marcaDaSaida(null);
  // When a plan is offered, the selector appears. Google does not carry over the selection:
  const signup = invitation ? null : await lerCadastroNaTela(createAdminClient());
  // Migration 9332: the link selects the currency (`?moeda=`, or the currency of `?plano=`), and the
  // selector only shows plans in that currency. If none is requested, it shows the full list as before.
  const plans = planosNaMoedaDoLink(signup?.oferecidos ?? [], { moeda: currency, plano: plan });
  const selection = selecionarPlanoDoLink(
    plan,
    plans,
    planoInicialDoSeletor(plans, signup?.padraoId ?? null),
    Boolean(invite),
  );
  // Google currently creates the account on the default plan; a link that selected an offered plan must not
  // lose that selection. An invalid link or an installation without plans follows the usual rule.
  const requiresPlanSelection = (signup?.exigeEscolha ?? false) || selection.linkEscolheuPlano;

  // A VALID invitation works in any mode — that's the whole point of the invitation.
  const mode = invitation ? null : await modoDeCadastro();
  const isInvitationOnly = mode === "so_convite";

  if (isInvitationOnly) {
    return (
      <div className="space-y-6 text-center">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("Sign-up by invite only")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isInvitationExpired
              ? t(
                  "This invite has expired or is no longer valid. Ask whoever invited you for a new one — this installation doesn't accept sign-up without an invite.",
                )
              : t(
                  "This installation doesn't accept open sign-up. If you were invited, use the link that arrived in your email — it already includes the invite.",
                )}
          </p>
        </div>
        <Button asChild className="w-full">
          <Link href="/login">{t("Log in")}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Create account")}</h1>
        <p className="text-sm text-muted-foreground">
          {invitation
            ? t("Create your password to join the company that invited you")
            : `${t("Start using")} ${brand.nome} ${t("in minutes")}`}
        </p>
        {mode === "com_aprovacao" && (
          <p className="text-sm text-muted-foreground">
            {t("In this installation, the company is only created after approval from an administrator.")}
          </p>
        )}
      </div>

      {isInvitationExpired && (
        <p
          role="alert"
          className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          {t(
            "This invite has expired or is no longer valid. Ask whoever invited you for a new one — creating an account now would open a new company, and that's not what you want.",
          )}
        </p>
      )}

      {selection.linkInvalido && (
        <p role="alert" className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20">
          {t("The plan in this link isn't available. Check the plan and period in the selector before continuing.")}
        </p>
      )}
      <SignupForm convite={invitation} planos={plans} planoInicial={selection.planoInicial} />
      {/* The invitation is carried through Google in the callback URL: without it, someone
          invited to sign up with Google would get a company of their own. */}
      {requiresPlanSelection ? (
        <p className="text-center text-xs text-muted-foreground">{t("To make sure the selected plan is the one you subscribe to, complete sign-up with email and password.")}</p>
      ) : (
        <>
          <EntrarComGoogle convite={invitation?.token} />
          {plans.length > 0 && (
            <p className="text-center text-xs text-muted-foreground">{t("With Google, the company starts on the default plan. To choose another one, use email and password.")}</p>
          )}
        </>
      )}

      <p className="text-center text-sm text-muted-foreground">
        {t("Already have an account?")}{" "}
        <Link
          href={
            invitation
              ? `/login?next=${encodeURIComponent(`/team/accept-invite/${invitation.token}`)}`
              : "/login"
          }
          className="font-medium text-foreground underline underline-offset-4"
        >
          {t("Log in")}
        </Link>
      </p>
    </div>
  );
}
