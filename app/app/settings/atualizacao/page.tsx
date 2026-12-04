import { notFound } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireMfaProof, loadAuthUser, isMfaOutstandingStrict } from "@/lib/auth/server";
import { UpdatePanel } from "./_components/UpdatePanel";

export const metadata = { title: "System update" };
export const dynamic = "force-dynamic";

/**
 * Só o dono do servidor. Um `notFound()` em vez de uma tela de "sem permissão"
 * porque, para quem não é dono, esta página simplesmente não faz parte do …
 */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  // Os botões batem em `POST /api/v1/system/update`, que exige o código provado
  // nesta sessão (`requirePlatformAdminEscrita`);
  if (!user.support) await requireMfaProof(isMfaOutstandingStrict);
  return (
    <>
      <div className="mx-auto w-full max-w-2xl px-6 pt-6">
        <CabecalhoDaSubTela idioma={user.idioma} />
      </div>
      <UpdatePanel />
    </>
  );
}
