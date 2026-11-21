import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { GOV_ORG, seedGov, sql } from "./gov-helpers";

/** `sql` usa `ON_ERROR_STOP=1`: o `23514` derruba a sessão, e o texto volta aqui. */
function recusaDe(script: string): string {
  try {
    sql(script);
    return "";
  } catch (e) {
    const erro = e as { stderr?: string; message?: string };
    return `${erro.stderr ?? ""}${erro.message ?? ""}`;
  }
}

/** Grava um pedido de prova e devolve o id. */
function gravaPedido(args: {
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

describe("pedido de plataforma sem integração nativa: origem genérica", () => {
  it("a origem genérica grava — a ponte da Tray não perde o pedido", () => {
    seedGov();
    const id = "eeeeeeee-0000-4000-8000-000000002442";

    gravaPedido({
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

  it("os três conectores nativos continuam aceitos", () => {
    seedGov();
    const nativos = ["nuvemshop", "vtex", "shopify"];
    for (const [i, provedor] of nativos.entries()) {
      gravaPedido({
        id: `eeeeeeee-0000-4000-8000-0000000025${i.toString().padStart(2, "0")}`,
        externalId: `${provedor}:10231`,
        provedor,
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

  it("valor fora do vocabulário continua barrado — a cerca não caiu", () => {
    seedGov();
    const recusa = recusaDe(`
      insert into public.orders
        (id, organization_id, external_id, external_provider, status, total_cents, ordered_at)
      values
        ('eeeeeeee-0000-4000-8000-000000002601', '${GOV_ORG}', 'loja:1', 'loja_inexistente',
         'paid', 100, '2026-10-01T12:00:00Z');
    `);

    expect(recusa, "a restrição não barrou valor fora do vocabulário").toContain(
      "orders_external_provider_check",
    );
  });

  it("a lista vigente é os três conectores mais a origem genérica", () => {
    seedGov();
    const definicao = sql(
      `select pg_get_constraintdef(oid)
         from pg_constraint
        where conname = 'orders_external_provider_check';`,
    );

    for (const valor of ["nuvemshop", "vtex", "shopify", "external"]) {
      expect(definicao, `lista sem ${valor}: ${definicao}`).toContain(`'${valor}'`);
    }
  });

  it("o clone da issue (restrição alargada à mão, pedido 'tray') re-aplica o bloco e fica com a guarda", () => {
    seedGov();
    const id = "eeeeeeee-0000-4000-8000-000000002670";
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const marcador = "-- ---- pedidos de plataforma sem conector próprio entram por origem genérica";
    const inicio = baseline.indexOf(marcador);
    expect(inicio, `marcador não encontrado no baseline.sql: ${marcador}`).toBeGreaterThan(-1);
    const fim = baseline.indexOf("\n-- ---- ", inicio + marcador.length);
    const bloco = fim < 0 ? baseline.slice(inicio) : baseline.slice(inicio, fim);

    sql(`
      alter table public.orders drop constraint orders_external_provider_check;
      alter table public.orders add constraint orders_external_provider_check
        check (external_provider in ('nuvemshop', 'vtex', 'shopify', 'tray')) not valid;
    `); // not valid: as pernas anteriores deste arquivo já gravaram 'external'
    try {
      // id diferente do da perna 1, que já gravou (external, tray:10231) neste banco
      gravaPedido({ id, externalId: "20462", provedor: "tray" });
      sql(bloco);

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
      sql(bloco);
    }
  });

  it("se a conversão colide, o bloco inteiro desfaz — a instalação fica com a restrição que tinha", () => {
    seedGov();
    const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
    const marcador = "-- ---- pedidos de plataforma sem conector próprio entram por origem genérica";
    const inicio = baseline.indexOf(marcador);
    const fim = baseline.indexOf("\n-- ---- ", inicio + marcador.length);
    const bloco = fim < 0 ? baseline.slice(inicio) : baseline.slice(inicio, fim);
    const ja = "eeeeeeee-0000-4000-8000-000000002671";
    const tray = "eeeeeeee-0000-4000-8000-000000002672";

    sql(`
      alter table public.orders drop constraint orders_external_provider_check;
      alter table public.orders add constraint orders_external_provider_check
        check (external_provider in ('nuvemshop', 'vtex', 'shopify', 'tray', 'external')) not valid;
    `);
    try {
      // caso forjado: a linha 'external' com o id prefixado já existe, então a
      // conversão da linha 'tray' recebe 23505
      gravaPedido({ id: ja, externalId: "tray:30001", provedor: "external" });
      gravaPedido({ id: tray, externalId: "30001", provedor: "tray" });

      const erro = recusaDe(bloco);
      expect(erro, "o bloco devia falhar na colisão").toMatch(/duplicate key|23505/);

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
      sql(`delete from public.orders where id in ('${ja}', '${tray}');`);
      sql(bloco);
    }
  });
});
