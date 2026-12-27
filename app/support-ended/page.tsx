import { translate } from "@/lib/i18n/dicionario";
import { redirect } from "next/navigation";
import { loadAuthUser } from "@/lib/auth/server";
import { ImpersonateBanner } from "@/components/app/ImpersonateBanner";
export default async function SupportEndedPage() {
  const user = await loadAuthUser();
  if (!user) redirect("/login");
  const t = (text: string) => translate(text, user.idioma);
  if (!user.support) redirect("/app/inbox");
  return (
    <main className="min-h-screen bg-background">
      <ImpersonateBanner
        ended
        impersonating={{
          agencyId: user.support.agency_id,
          tenantId: user.support.organization_id,
          tenantName: user.support.name,
          expiresAt: user.support.expires_at,
        }}
      />
      <div className="mx-auto max-w-xl p-8">
        <h1 className="text-xl font-semibold">{t("End the assist session to continue")}</h1>
        <p className="mt-3 text-muted-foreground">
          {t(
            "The time limit or permissions for this session have changed. Exit the assist session to return to your organization.",
          )}
        </p>
      </div>
    </main>
  );
}
