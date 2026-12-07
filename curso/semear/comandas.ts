import pg from "pg";

import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";
import { requireLocalDatabase } from "../seguranca";
import { seed as semearFinanceiro } from "./financeiro";

const id = (block: number, n: number) => `f1b0000${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TAB = { finalizada: id(4, 1), cancelada: id(4, 2), aberta: id(4, 3) };
const TYPE = { pilates: id(6, 1), avaliacao: id(6, 2) };
const CUSTOMER_SERVICE = [1, 2, 3].map((n) => id(7, n));
const ADDRESS = "Rua das Acácias, 120 — 3º andar, sala 3";

const withoutTable = (e: { code?: string; message: string } | null) =>
  e !== null && (e.code === "PGRST205" || e.code === "42P01");

async function ensureTabTables(c: Context) {
  const { error } = await c.db.from("sales").select("id").limit(1);
  if (!withoutTable(error)) return assertNoError({ error }, "ler comandas");
  const cli = new pg.Client({ connectionString: requireLocalDatabase(process.env.SUPABASE_DB_URL) });
  await cli.connect();
  try {
    const identity = await cli.query("select id from public.organizations where id = $1", [c.org]);
    if (identity.rowCount !== 1) throw new Error("Postgres direto não corresponde à organização da bancada Supabase");
    await cli.query("select public.fn_financeiro_provisionar()");
    await cli.query("notify pgrst, 'reload schema'");
  } finally {
    await cli.end();
  }
  for (let i = 0; i < 40; i++) {
    const r = await c.db.from("sales").select("id").limit(1);
    if (!withoutTable(r.error)) return assertNoError(r, "ler comandas");
    await new Promise((ok) => setTimeout(ok, 250));
  }
  throw new Error("as tabelas da comanda não apareceram na API depois de provisionar o módulo");
}

export async function clear(c: Context) {
  const { db, org } = c;
  const { error } = await db.from("sales").select("id").limit(1);
  if (!withoutTable(error)) {
    assertNoError({ error }, "ler comandas");
    assertNoError(
      await db.from("sale_items").delete().eq("organization_id", org).in("event_type_id", Object.values(TYPE)),
      "limpar itens dos serviços de pilates",
    );
    assertNoError(
      await db.from("sales").delete().eq("organization_id", org).in("id", Object.values(TAB)),
      "limpar comandas",
    );
    assertNoError(
      await db.from("sales").delete().eq("organization_id", org).in("appointment_id", CUSTOMER_SERVICE),
      "limpar comandas dos atendimentos",
    );
  }
  assertNoError(
    await db.from("calendar_appointments").delete().eq("organization_id", org).in("id", CUSTOMER_SERVICE),
    "limpar atendimentos de pilates",
  );
  assertNoError(
    await db.from("calendar_event_types").delete().eq("organization_id", org).in("id", Object.values(TYPE)),
    "limpar serviços de pilates",
  );
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  await ensureTabTables(c);
  await clear(c);

  assertNoError(
    await db.from("modulos_instalados").upsert(
      {
        modulo: "financeiro", estado: "ativo", instalado_em: timeAgo(30 * 24 * 60), instalado_por: person.helena,
        reaplicado_em: timeAgo(30 * 24 * 60), motivo_suspensao: null,
      },
      { onConflict: "modulo" },
    ),
    "módulo Comandas instalado",
  );
  await semearFinanceiro(c);
  const pix = requireValue(
    await db.from("payment_methods").select("id").eq("organization_id", org).eq("name", "Pix").eq("is_active", true).limit(1).single(),
    "forma Pix",
  ) as { id: string };

  assertNoError(
    await db.from("calendar_event_types").insert([
      {
        id: TYPE.pilates, organization_id: org, name: demo("Aula de pilates"), slug: "aula-de-pilates-em-grupo",
        category: "procedimento", duration_minutes: 50, default_owner_user_id: person.ana, location_kind: "in_person",
        location_details: ADDRESS, default_price_cents: 12_000, is_active: true, requires_confirmation: false, position: 300,
      },
      {
        id: TYPE.avaliacao, organization_id: org, name: demo("Avaliação de pilates"), slug: "avaliacao-de-pilates",
        category: "consulta", duration_minutes: 30, default_owner_user_id: person.ana, location_kind: "in_person",
        location_details: ADDRESS, default_price_cents: null, is_active: true, requires_confirmation: false, position: 301,
      },
    ]),
    "serviços de pilates",
  );

  const customerService = (n: number, type: string, title: string, minutes: number, status: string) => ({
    id: CUSTOMER_SERVICE[n - 1], organization_id: org, event_type_id: type, title: demo(title),
    starts_at: timeAgo(minutes), ends_at: timeAgo(minutes - 50), time_zone: "America/Sao_Paulo", status,
    owner_user_id: person.ana, location_kind: "in_person", location_details: ADDRESS,
    created_by_kind: "user", created_by_user_id: person.helena, source: "ui",
  });
  assertNoError(
    await db.from("calendar_appointments").insert([
      customerService(1, TYPE.pilates, "Aula de pilates — Tereza Gomes", 27 * 60, "completed"),
      customerService(2, TYPE.pilates, "Aula de pilates — Osvaldo Pires", 26 * 60, "completed"),
      customerService(3, TYPE.avaliacao, "Avaliação de pilates — Camila Rocha", 25 * 60, "confirmed"),
    ]),
    "atendimentos de ontem",
  );

  assertNoError(
    await db.from("sales").insert([
      {
        id: TAB.finalizada, organization_id: org, number: 41, status: "finalized", total_cents: 28_000,
        currency: "BRL", payment_method_id: pix.id, finalized_at: timeAgo(28 * 60), attendant_user_id: person.ana,
        created_by_user_id: person.ana, created_at: timeAgo(29 * 60),
      },
      {
        id: TAB.cancelada, organization_id: org, number: 42, status: "cancelled", total_cents: 0, currency: "BRL",
        cancelled_at: timeAgo(3 * 60), cancel_reason: "Lançada em duplicidade.", attendant_user_id: person.ana,
        created_by_user_id: person.ana, created_at: timeAgo(4 * 60),
      },
      {
        id: TAB.aberta, organization_id: org, number: 43, status: "open", total_cents: 0, currency: "BRL",
        attendant_user_id: person.ana, created_by_user_id: person.ana, created_at: timeAgo(40),
      },
    ]),
    "comandas",
  );
  const item = (n: number, sale: string, description: string, price: number) => ({
    id: id(5, n), organization_id: org, sale_id: sale, event_type_id: null, description: demo(description),
    attendant_user_id: person.ana, quantity: 1, unit_price_cents: price, discount_cents: 0, total_cents: price,
    commission_percent: 0,
  });
  assertNoError(
    await db.from("sale_items").insert([
      item(1, TAB.finalizada, "Consulta com a nutricionista", 28_000),
      item(2, TAB.cancelada, "Consulta com a nutricionista", 28_000),
      item(3, TAB.aberta, "Sessão de fisioterapia", 15_000),
    ]),
    "itens das comandas",
  );
}
