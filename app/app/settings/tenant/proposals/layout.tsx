import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Doc 79: Propostas é módulo opcional da INSTALAÇÃO, além de capacidade da
 * empresa.
 */
export default async function Layout({ children }: { children: ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "propostas"))) notFound();
  return <>{children}</>;
}
