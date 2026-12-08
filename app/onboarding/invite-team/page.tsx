import { emailConfigured } from "@/lib/email/roteador";
import { InviteTeamForm } from "./_form";
import { requireAuth } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export default async function InviteTeamPage() {
  const user = await requireAuth();
  const idioma = user.idioma;
  const emailReady = await emailConfigured();
  return (
    <div className="space-y-6">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight">{translate("Who works with it", idioma)}</h2>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Your employee doesn't work alone: when it hands a conversation off, one of these people takes over.",
            idioma,
          )}
        </p>
      </header>
      {!emailReady ? (
        <div className="rounded-md border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="font-medium">{translate("This installation doesn't send email yet.", idioma)}</p>
          {/*
            A frase anterior dizia que os convites ficariam "registrados
            localmente" — e isso é falso: não existe tabela de convites, o
            convite É o link assinado. Quem confiasse na frase iria procurar
            depois uma lista de pendentes que nunca existiu. E o nome da
            variável de ambiente não ajuda quem só quer chamar um colega.
          */}
          <p className="mt-1">
            {translate(
              "You get a link for each person and send it however you like — WhatsApp, email, whatever you prefer. The link is the invite: whoever opens it joins your company.",
              idioma,
            )}
          </p>
        </div>
      ) : null}
      <InviteTeamForm />
    </div>
  );
}
