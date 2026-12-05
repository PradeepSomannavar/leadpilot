import { redirect } from "next/navigation";

import { canCreateUserWithPassword } from "@/lib/auth/criar-pessoa-com-senha";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { CriarUsuarioForm } from "./_components/CriarUsuarioForm";

export const dynamic = "force-dynamic";

/** `/app/team/novo` — criar a pessoa SEM convite (#3876). */
export default async function TeamNovoUsuarioPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg || ROLE_RANK[activeOrg.role] < ROLE_RANK.admin) {
    redirect("/403");
  }
  if (!(await canCreateUserWithPassword(user, createAdminClient()))) {
    redirect("/app/team/invite");
  }
  const idioma = user.idioma;
  const t = (texto: string) => translate(texto, idioma);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Create user with password")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "The account is created ready to use, with a temporary password that appears once on creation. On first access the person must choose their own password. No email is sent.",
          )}
        </p>
      </header>
      <CriarUsuarioForm />
    </div>
  );
}
