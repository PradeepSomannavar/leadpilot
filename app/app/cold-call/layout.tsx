import { notFound } from "next/navigation";

import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Cold Call is an optional installation module, disabled by default (#3933).
 * When disabled, the screen is unavailable to everyone:
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await moduloLigado(createAdminClient(), "cold_call"))) notFound();
  return children;
}
