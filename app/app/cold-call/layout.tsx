import { notFound } from "next/navigation";

import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Cold Call is an optional installation module, disabled by default (#3933).
 * When disabled, the screen is unavailable to everyone:
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "cold_call"))) notFound();
  return children;
}
