import { notFound } from "next/navigation";

import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Customer service scripts are an optional installation module (doc 64),
 * disabled by default.
 */
export default async function RoteirosLayout({ children }: { children: React.ReactNode }) {
  if (!(await moduloLigado(createAdminClient(), "fluxos_atendimento"))) notFound();
  return children;
}
