import { requireAuth } from "@/lib/auth/server";
import { AjudaConteudo } from "./_client";

/** HELP INSIDE THE PRODUCT — the index that was missing (issue #3567, slice F1). */
export const dynamic = "force-dynamic";

export default async function AjudaPage() {
  await requireAuth();
  return <AjudaConteudo />;
}
