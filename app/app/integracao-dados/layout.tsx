import { notFound } from "next/navigation";

import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

/** O banco externo é módulo opcional da instalação, desligado por padrão (doc 37). */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "banco_externo"))) notFound();
  return children;
}
