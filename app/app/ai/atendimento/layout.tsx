import { notFound } from "next/navigation";

import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Customer service scripts are an optional installation module (doc 64),
 * disabled by default.
 */
export default async function ScriptsLayout({ children }: { children: React.ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "fluxos_atendimento"))) notFound();
  return children;
}
