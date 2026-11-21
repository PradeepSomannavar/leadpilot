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
  const [pedidos, crmVivo] = [ids[0]!, ids[ids.length - 1]!];
  const vistos: string[] = [];
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const canal = cli
    .channel("discriminador-leads")
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "crm_leads" },
      (p: { new?: Record<string, unknown> }) => vistos.push(String(p.new?.id ?? "?").slice(0, 8)),
    );
  console.info(`[canal] UPDATE em crm_leads, sem filtro: ${await new Promise<string>((r) => canal.subscribe((s) => r(s)))}`);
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
    `\n  chegaram: ${vistos.join(", ") || "(nenhum)"}\n` +
      ids
        .map((id) => `  ${id.slice(0, 8)} → ${vistos.includes(id.slice(0, 8)) ? "CHEGOU" : "sumiu"}`)
        .join("\n"),
  );
  void pedidos;
  void crmVivo;
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ prova falhou:", err);
  process.exit(1);
});
