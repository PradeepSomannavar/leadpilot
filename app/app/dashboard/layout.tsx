import { notFound } from "next/navigation";

import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "painel_atendimento"))) notFound();
  return children;
}
