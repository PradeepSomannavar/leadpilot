import { notFound } from "next/navigation";

import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * A comanda é MÓDULO DE TABELA do ADR-0002 (D2/D3): as cinco tabelas nascem em
 * `fn_financeiro_provisionar()` e só existem onde `modulos_instalados` tem a …
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await moduloLigado(createAdminClient(), "financeiro"))) notFound();
  return children;
}
