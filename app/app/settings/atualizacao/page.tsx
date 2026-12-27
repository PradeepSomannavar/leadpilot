import { notFound } from "next/navigation";

import { SubpageHeader } from "@/components/settings/SubScreenHeader";
import { requireMfaProof, loadAuthUser, isMfaOutstandingStrict } from "@/lib/auth/server";
import { UpdatePanel } from "./_components/UpdatePanel";

export const metadata = { title: "System update" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  if (!user.support) await requireMfaProof(isMfaOutstandingStrict);
  return (
    <>
      <div className="mx-auto w-full max-w-2xl px-6 pt-6">
        <SubpageHeader idioma={user.idioma} />
      </div>
      <UpdatePanel />
    </>
  );
}
