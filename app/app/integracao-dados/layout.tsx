import { notFound } from "next/navigation";

import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function Layout({ children }: { children: React.ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "banco_externo"))) notFound();
  return children;
}
