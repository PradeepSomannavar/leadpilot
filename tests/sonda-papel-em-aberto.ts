import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { CREDS, carimbar } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const RUN = randomUUID().slice(0, 6);

async function entrar() {
  const cli = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const r = await cli.auth.signInWithPassword({
    email: (CREDS.users as Record<string, { email: string }>).manager!.email,
    password: CREDS.password as string,
  });
  if (!r.data.session) throw new Error(`não autenticou: ${r.error?.message}`);
  return { cli, token: r.data.session.access_token };
}

async function main(): Promise<void> {
  carimbar(["tests/sonda-papel-em-aberto.ts"]);
  const MINUTOS = Number(process.env.MINUTOS ?? "10");

  // ---- receita A: a minha, exatamente como estava nas medições sob suspeita ---
  const a = await entrar();
  a.cli.realtime.setAuth(a.token);
  const canalA = a.cli.channel(`papel-receita-A-${RUN}`).on(
    "postgres_changes",
    { event: "INSERT", schema: "public", table: "crm_lead_activities" },
    () => {},
  );
  const stA = await new Promise<string>((r) => canalA.subscribe((s) => r(s)));

  // ---- receita B: a do @DevVivo -------------------------------------------
  const b = await entrar();
  b.cli.realtime.connect();
  await new Promise((r) => setTimeout(r, 2000));
  b.cli.realtime.setAuth(b.token);
  const canalB = b.cli.channel(`papel-receita-B-${RUN}`).on(
    "postgres_changes",
    { event: "INSERT", schema: "public", table: "crm_lead_activities" },
    () => {},
  );
  const stB = await new Promise<string>((r) => canalB.subscribe((s) => r(s)));

  console.info(
    `\n=== DUAS ASSINATURAS ABERTAS — consulte agora ===\n` +
      `  receita-A (minha)      canal "papel-receita-A-${RUN}"  → ${stA}\n` +
      `  receita-B (do DevVivo) canal "papel-receita-B-${RUN}"  → ${stB}\n\n` +
      `  select claims_role::text, filters from realtime.subscription;\n\n` +
      `  Os dois dizem SUBSCRIBED. Se um deles estiver registrado como anon, o\n` +
      `  SUBSCRIBED é do cliente e não do servidor — e é isso que se quer ver.\n` +
      `  Seguro abertas por ${MINUTOS} minutos.`,
  );

  for (let m = 1; m <= MINUTOS; m++) {
    await new Promise((r) => setTimeout(r, 60_000));
    console.info(`  [aberto há ${m}min de ${MINUTOS}]`);
  }
  await a.cli.removeAllChannels();
  await b.cli.removeAllChannels();
  console.info("=== fechadas ===");
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ sonda falhou:", err);
  process.exit(1);
});
