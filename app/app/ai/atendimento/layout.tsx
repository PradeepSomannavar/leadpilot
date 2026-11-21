import { notFound } from "next/navigation";

import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Os roteiros de atendimento são MÓDULO OPCIONAL da instalação (doc 64),
 * desligado por padrão:
 */
export default async function RoteirosLayout({ children }: { children: React.ReactNode }) {
  if (!(await moduloLigado(createAdminClient(), "fluxos_atendimento"))) notFound();
  return children;
}
