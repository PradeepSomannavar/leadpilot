import { notFound } from "next/navigation";

import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Companies, people and imports are an optional installation module, disabled
 * by default (doc 68). When disabled, these screens do not exist for anyone:
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "crm_b2b"))) notFound();
  return children;
}
