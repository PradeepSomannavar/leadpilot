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

// A aba no idioma do visitante, como o corpo (`lib/i18n/titulo-da-tela-publica.ts`).
export const generateMetadata = () => tituloDaTelaPublica((t) => t("Create account"));

/**
 * Aceita `?invite=<token>`: é o caminho de quem foi convidado e ainda não tem
 * conta. Sem isso, essa pessoa criava uma conta comum, e o provisionamento —
 * sem encontrar vínculo nenhum — abria uma organização e a tornava admin dela.
 *
 * O token só é lido aqui para MONTAR a tela (esconder o nome da empresa, travar
 * o e-mail). Quem decide o que ele vale é o servidor, duas vezes: ao criar a
 * conta e ao confirmar o e-mail.
 *
 * ── A recusa por política (migration 0233) ──────────────────────────────────
 *
 * Quando a instalação está em `so_convite`, esta tela RECUSA em vez de mostrar
 * o formulário — mas só nesse modo, e só sem convite válido. Ela é a SUPERFÍCIE
 * da recusa, nunca a autoridade: `signUp()` e `/auth/confirm` recusam por conta
 * própria, porque esta tela é adulterável e a server action é chamável direto.
 *
 * Por que uma tela e não um 403 do proxy: um 403 cru não tem marca, não tem
 * idioma e não tem saída — é o `return` mudo que o invariante 6(c) do Sistema
 * Vivo proíbe, e é péssima primeira impressão de um produto que se vende pela
 * instalação. Medido: a regra de nginx que fazia isso numa instalação real
 * barrou junto o `/signup?invite=…`, porque proxy não sabe o que é um convite.
 */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; plano?: string | string[]; moeda?: string | string[] }>;
}) {
  const { invite, plano, moeda } = await searchParams;
  const payload = invite ? verifyInviteToken(invite) : null;
  const convite = invite && payload ? { token: invite, email: payload.email } : undefined;
  const conviteExpirado = Boolean(invite) && !payload;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const idioma = await idiomaDoVisitante(
    (user?.user_metadata?.locale as string | undefined) ?? null,
  );
  const t = (texto: string) => traduzir(texto, idioma);
  // O nome da marca vem do resolvedor que LÊ O BANCO (`marcaDaSaida`: banco
  // acima do `.env`, e nunca lança) — `branding()` só veria a semente do `.env`,
  // e o convite não muda isso (#2511, mesmo defeito das páginas `/legal`).
  const marca = await marcaDaSaida(null);
  // Com plano oferecido, o seletor aparece. O Google não leva a escolha: ele
  // some enquanto não há plano padrão — o gatilho recusaria a empresa —, e com
  // padrão a empresa dele nasce no padrão. Sem plano nenhum, nasce isenta e o
  // Google fica (doc 146, opção B). O critério é o de `lib/cobranca/cadastro.ts`,
  // o mesmo do gatilho. Leitura que falha não esconde nada: quem recusa é a action.
  const cadastro = convite ? null : await lerCadastroNaTela(createAdminClient());
  // Migration 9332: o link escolhe a moeda (`?moeda=`, ou a do `?plano=`), e o
  // seletor mostra só os planos nela. Sem pedido, a lista inteira, como sempre.
  const planos = planosNaMoedaDoLink(cadastro?.oferecidos ?? [], { moeda, plano });
  const selecao = selecionarPlanoDoLink(
    plano,
    planos,
    planoInicialDoSeletor(planos, cadastro?.padraoId ?? null),
    Boolean(invite),
  );
  // O Google atual cria no padrão; um link que escolheu um plano oferecido não
  // pode perdê-la. Link inválido ou instalação sem plano seguem a regra de sempre.
  const googleSemPlano = (cadastro?.exigeEscolha ?? false) || selecao.linkEscolheuPlano;

  // Convite VÁLIDO passa em qualquer modo — é o ponto inteiro do convite.
  const modo = convite ? null : await modoDeCadastro();
  const soPorConvite = modo === "so_convite";

  if (soPorConvite) {
    return (
      <div className="space-y-6 text-center">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("Sign-up by invite only")}
          </h1>
          <p className="text-sm text-muted-foreground">
            {conviteExpirado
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
          {convite
            ? t("Create your password to join the company that invited you")
            : `${t("Start using")} ${marca.nome} ${t("in minutes")}`}
        </p>
        {modo === "com_aprovacao" && (
          <p className="text-sm text-muted-foreground">
            {t("In this installation, the company is only created after approval from an administrator.")}
          </p>
        )}
      </div>

      {conviteExpirado && (
        <p
          role="alert"
          className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          {t(
            "This invite has expired or is no longer valid. Ask whoever invited you for a new one — creating an account now would open a new company, and that's not what you want.",
          )}
        </p>
      )}

      {selecao.linkInvalido && (
        <p role="alert" className="rounded-md border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm dark:border-amber-500/30 dark:bg-amber-950/20">
          {t("The plan in this link isn't available. Check the plan and period in the selector before continuing.")}
        </p>
      )}
      <SignupForm convite={convite} planos={planos} planoInicial={selecao.planoInicial} />
      {/* O convite atravessa o Google na URL de retorno: sem ele, quem foi
          convidado e cria a conta com Google ganharia uma empresa própria. */}
      {googleSemPlano ? (
        <p className="text-center text-xs text-muted-foreground">{t("To make sure the selected plan is the one you subscribe to, complete sign-up with email and password.")}</p>
      ) : (
        <>
          <EntrarComGoogle convite={convite?.token} />
          {planos.length > 0 && (
            <p className="text-center text-xs text-muted-foreground">{t("With Google, the company starts on the default plan. To choose another one, use email and password.")}</p>
          )}
        </>
      )}

      <p className="text-center text-sm text-muted-foreground">
        {t("Already have an account?")}{" "}
        <Link
          href={
            convite
              ? `/login?next=${encodeURIComponent(`/team/accept-invite/${convite.token}`)}`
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
