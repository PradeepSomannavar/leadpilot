import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { outputBranding } from "@/lib/branding/exit";
import { RecoverOrganizationForm } from "@/components/auth/RecoverOrganizationForm";
import { signupMode } from "@/lib/auth/registration-policy";
import { requestState } from "@/lib/auth/registration-requests";
import { translate } from "@/lib/i18n/dicionario";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { readSignupView, initialSelectorPlan } from "@/lib/billing/registration";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export default async function GetStartedPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (activeOrg) redirect("/app/inbox");

  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  const nomeSugerido = (authUser?.user_metadata?.org_name as string | undefined) ?? undefined;

  const t = (texto: string) => translate(texto, user.idioma);

  const comAprovacao = (await signupMode()) === "com_aprovacao";
  const pedido = comAprovacao ? await requestState(user.id) : null;
  const aguardando = pedido === "pending" || pedido === "rejected";

  const marca = await outputBranding(null);

  const cadastro = aguardando ? null : await readSignupView(createAdminClient());
  const planos = cadastro?.oferecidos ?? [];
  const escolhido = authUser?.user_metadata?.cobranca_plan_id;
  const planoInicial = planos.some((p) => p.id === escolhido)
    ? (escolhido as string)
    : initialSelectorPlan(planos, cadastro?.padraoId ?? null);

  return (
    <IdiomaProvider locale={user.idioma}>
      <main className="bg-muted/40 flex min-h-screen items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-6 rounded-lg border bg-background p-6 shadow-sm">
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-wider text-muted-foreground">
              {marca.nome}
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">
              {pedido === "pending"
                ? t("Request sent")
                : pedido === "rejected"
                  ? t("Request not approved")
                  : t("Set up your organization")}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {pedido === "pending"
                ? t(
                    "Your request to open the company is with whoever administers this installation. Once it's approved, just log in again.",
                  )
                : pedido === "rejected"
                  ? t(
                      "Whoever administers this installation didn't approve the request. If you received an invite, use the link that arrived in your email.",
                    )
                  : comAprovacao
                    ? t(
                        "Your account has been confirmed. On this installation, the company is only created after approval from whoever administers it. Check the company name and send the request.",
                      )
                    : t(
                        "Your account is confirmed, but the initial organization hasn't been created yet. Enter your company's name to complete your first login and start the CRM onboarding.",
                      )}
            </p>
          </div>
          {!aguardando && (
            <RecoverOrganizationForm nomeSugerido={nomeSugerido} comAprovacao={comAprovacao} planos={planos} planoInicial={planoInicial} />
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              "If you received an invite, don't create a new organization. Use the invite link or ask your admin to resend it.",
            )}
          </p>
        </div>
      </main>
    </IdiomaProvider>
  );
}
