import { requireAuth } from "@/lib/auth/server";
import { AjudaConteudo } from "./_client";

/** A AJUDA DENTRO DO PRODUTO — o índice que faltava (issue #3567, fatia F1). */
export const dynamic = "force-dynamic";

export default async function AjudaPage() {
  await requireAuth();
  return <AjudaConteudo />;
}
