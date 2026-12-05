import type { Metadata } from "next";

import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

import { NovaCampanha } from "./_client";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "New campaign" };

export default async function NovaCampanhaPage() {
  // Doc 305 (A): the "E-mail" option follows the `campanha_por_email` module, disabled by default.
  return <NovaCampanha emailLigado={await isModuleEnabled(createAdminClient(), "campanha_por_email")} />;
}
