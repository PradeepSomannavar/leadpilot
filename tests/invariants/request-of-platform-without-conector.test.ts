import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";


function refusalOf(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const error = e as { stderr?: string; message?: string };
    return `${error.stderr ?? ""}${error.message ?? ""}`;
  }
}


function writesOrder(args: {
  id: string;
  externalId: string;
  provedor: string;
  payload?: string;
}): void {
  sql(`
    insert into public.orders
      (id, organization_id, external_id, external_provider, status, total_cents, ordered_at, payload)
    values
      ('${args.id}', '${GOV_ORG}', '${args.externalId}', '${args.provedor}',
       'paid', 129900, '2026-10-01T12:00:00Z', '${args.payload ?? "{}"}');
  `);
}

describe("platform request without native integration: generic origin", () => {
  it("generic source writes — Tray bridge does not lose the request", () => {
    seedGov();
    const id = "eeeeeeee-0000-4000-8000-000000002442";

    writesOrder({
      id,
      externalId: "tray:10231",
      provedor: "external",
      payload: '{"platform":"tray","pedido":"10231"}',
    });

    expect(sql(`select count(*) from public.orders where id = '${id}';`)).toBe("1");
    expect(
      sql(`select payload ->> 'platform' from public.orders where id = '${id}';`),
    ).toBe("tray");
  });

  it("the three native connectors continue to be accepted", () => {
    seedGov();
    const nativos = ["nuvemshop", "vtex", "shopify"];
    for (const [i, provider] of nativos.entries()) {
      writesOrder({
        id: `eeeeeeee-0000-4000-8000-0000000025${i.toString().padStart(2, "0")}`,
        externalId: `${provider}:10231`,
        provedor: provider,
      });
    }
    expect(
      sql(
        `select count(*) from public.orders
          where external_provider in ('nuvemshop', 'vtex', 'shopify')
            and external_id like '%:10231';`,
      ),
    ).toBe("3");
  });

  it("value outside the vocabulary remains barred — the fence did not fall", () => {
    seedGov();
    const refusal = refusalOf(`
      insert into public.orders
        (id, organization_id, external_id, external_provider, status, total_cents, ordered_at)
      values
        ('eeeeeeee-0000-4000-8000-000000002601', '${GOV_ORG}', 'loja:1', 'loja_inexistente',
         'paid', 100, '2026-10-01T12:00:00Z');
    `);

    expect(refusal, "a restrição não barrou valor fora do vocabulário").toContain(
      "orders_external_provider_check",
    );
  });

  it("the current list is the three connectors plus the generic origin", () => {
    seedGov();
    const definition = sql(
      `select pg_get_constraintdef(oid)
         from pg_constraint
        where conname = 'orders_external_provider_check';`,
    );

    for (const value of ["nuvemshop", "vtex", "shopify", "external"]) {
      expect(definition, `lista sem ${value}: ${definition}`).toContain(`'${value}'`);
    }
  });

  it("the issue clone (hand-extended restriction, 'tray' request) re-applies the block and takes custody", () => {
    seedGov();
    const id = "eeeeeeee-0000-4000-8000-000000002670";
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const marker = "-- ---- pedidos de plataforma sem conector próprio entram por origem genérica";
    const start = baseline.indexOf(marker);
    expect(start, `marcador não encontrado no baseline.sql: ${marker}`).toBeGreaterThan(-1);
    const end = baseline.indexOf("\n-- ---- ", start + marker.length);
    const block = end < 0 ? baseline.slice(start) : baseline.slice(start, end);

    sql(`
      alter table public.orders drop constraint orders_external_provider_check;
      alter table public.orders add constraint orders_external_provider_check
        check (external_provider in ('nuvemshop', 'vtex', 'shopify', 'tray')) not valid;
    `);
    try {

      writesOrder({ id, externalId: "20462", provedor: "tray" });
      sql(block);

      expect(
        sql(
          `select external_provider || '|' || external_id || '|' || (payload ->> 'platform')
             from public.orders where id = '${id}';`,
        ),
      ).toBe("external|tray:20462|tray");
      expect(
        sql(
          `select pg_get_constraintdef(oid) from pg_constraint
            where conname = 'orders_external_provider_check';`,
        ),
        "o update deixou a tabela sem a restrição",
      ).toContain("'external'");
    } finally {
      sql(`delete from public.orders where id = '${id}';`);
      sql(block);
    }
  });

  it("if the conversion collides, the entire block undoes — the installation is left with the restriction it had", () => {
    seedGov();
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const marker = "-- ---- pedidos de plataforma sem conector próprio entram por origem genérica";
    const start = baseline.indexOf(marker);
    const end = baseline.indexOf("\n-- ---- ", start + marker.length);
    const block = end < 0 ? baseline.slice(start) : baseline.slice(start, end);
    const already = "eeeeeeee-0000-4000-8000-000000002671";
    const tray = "eeeeeeee-0000-4000-8000-000000002672";

    sql(`
      alter table public.orders drop constraint orders_external_provider_check;
      alter table public.orders add constraint orders_external_provider_check
        check (external_provider in ('nuvemshop', 'vtex', 'shopify', 'tray', 'external')) not valid;
    `);
    try {


      writesOrder({ id: already, externalId: "tray:30001", provedor: "external" });
      writesOrder({ id: tray, externalId: "30001", provedor: "tray" });

      const error = refusalOf(block);
      expect(error, "o bloco devia falhar na colisão").toMatch(/duplicate key|23505/);

      expect(
        sql(
          `select pg_get_constraintdef(oid) from pg_constraint
            where conname = 'orders_external_provider_check';`,
        ),
        "a falha deixou a tabela sem a restrição (o drop ficou feito)",
      ).toContain("'tray'");
      expect(
        sql(`select external_provider || '|' || external_id from public.orders where id = '${tray}';`),
        "a falha deixou a conversão pela metade",
      ).toBe("tray|30001");
    } finally {
      sql(`delete from public.orders where id in ('${already}', '${tray}');`);
      sql(block);
    }
  });
});
