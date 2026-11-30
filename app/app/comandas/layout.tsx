import { notFound } from "next/navigation";

import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Tabs are a TABLE MODULE under ADR-0002 (D2/D3): the five tables are created by
 * `fn_financeiro_provisionar()` and only exist where `modulos_instalados` has the …
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await moduloLigado(createAdminClient(), "financeiro"))) notFound();
  return children;
}
