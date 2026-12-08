import { redirect } from "next/navigation";

import { SubpageHeader } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ProposalTemplates } from "./_client";

export const metadata = { title: "Proposal templates" };

export default async function ProposalTemplatesPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  return (
    <>
      <div className="mx-auto w-full max-w-3xl px-6 pt-6">
        <SubpageHeader idioma={user.idioma} />
      </div>
      <ProposalTemplates />
    </>
  );
}
