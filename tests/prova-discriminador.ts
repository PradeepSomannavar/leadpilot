import { createClient } from "@supabase/supabase-js";

import { carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main(): Promise<void> {
  carimbar(["tests/prova-discriminador.ts"]);
  const ids = process.argv.slice(2);
  const [orders, crmAlive] = [ids[0]!, ids[ids.length - 1]!];
  const seen: string[] = [];
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const channel = cli
    .channel("discriminador-leads")
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "crm_leads" },
      (p: { new?: Record<string, unknown> }) => seen.push(String(p.new?.id ?? "?").slice(0, 8)),
    );
  console.info(`[canal] UPDATE em crm_leads, sem filtro: ${await new Promise<string>((r) => channel.subscribe((s) => r(s)))}`);
  await new Promise((r) => setTimeout(r, 2500));

  for (const id of ids) {
    const { error } = await admin
      .from("crm_leads")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new Error(`update ${id.slice(0, 8)}: ${error.message}`);
  }
  await new Promise((r) => setTimeout(r, 9000));

  console.info(
    `\n  chegaram: ${seen.join(", ") || "(nenhum)"}\n` +
      ids
        .map((id) => `  ${id.slice(0, 8)} → ${seen.includes(id.slice(0, 8)) ? "CHEGOU" : "sumiu"}`)
        .join("\n"),
  );
  void orders;
  void crmAlive;
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
