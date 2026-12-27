import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function Layout({ children }: { children: ReactNode }) {
  if (!(await isModuleEnabled(createAdminClient(), "propostas"))) notFound();
  return <>{children}</>;
}
