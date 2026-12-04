import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const baseline = readFileSync(join(__dirname, "..", "..", "supabase", "baseline.sql"), "utf8");


function withoutComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}


const block = (() => {
  const i = baseline.indexOf("-- ---- comanda, financeiro");
  expect(i, "o bloco do módulo financeiro sumiu do baseline").toBeGreaterThan(-1);
  return withoutComments(baseline.slice(i));
})();

function bodyOfFunction(name: string): string {
  const f = block.slice(block.lastIndexOf(`create or replace function public.${name}`));
  const end = f.indexOf(`revoke execute on function public.${name}`);
  expect(end, `não achei o revoke de ${name}`).toBeGreaterThan(0);
  return f.slice(0, end);
}

describe("invariant 1 — nothing is deleted", () => {
  it("the command cancels by STATUS, not by delete", () => {
    expect(block).toMatch(/status text not null default 'open'[\s\S]{0,120}'cancelled'/);
  });

  it("the item only drops together if the ORGANIZATION leaves", () => {
    expect(block).toMatch(/sale_id uuid not null references public\.sales\(id\) on delete cascade/);
  });
});

describe("invariant 2 — balance is always derived", () => {
  it("none of the module tables have a balance column", () => {
    const suspeitas = [
      ...block.matchAll(/^\s*(\w*balance\w*|\w*saldo\w*|points_total|total_points)\s/gim),
    ];
    expect(
      suspeitas.map((m) => m[1]),
      "saldo gravado diverge dos lançamentos no primeiro estorno, sem dar sinal",
    ).toEqual([]);
  });

  it("loyalty is ledger: signed points, without type column", () => {
    expect(block).toMatch(/create table if not exists public\.loyalty_ledger/);
    expect(block).toMatch(/points integer not null/);
    expect(block.slice(block.indexOf("loyalty_ledger"))).not.toMatch(
      /^\s*type text not null[\s\S]{0,60}(ganho|resgate)/im,
    );
  });
});

describe("invariant 3 — reversal is counter-release", () => {
  it("the launch points to what is reversed", () => {
    expect(block).toMatch(/reverses_entry_id uuid references public\.financial_entries\(id\)/);
  });

  it("the reversal function INSERTS, and never deletes the original", () => {
    const body = bodyOfFunction("fn_estornar_comanda");
    expect(body).toMatch(/insert into public\.financial_entries/);
    expect(body, "estorno que apaga não conta história nenhuma").not.toMatch(
      /delete\s+from\s+public\.financial_entries/i,
    );
  });

  it("paid release is immutable by TRIGGER, not by convention", () => {
    expect(block).toMatch(/create or replace function public\.fn_lancamento_pago_e_imutavel/);
    expect(block).toMatch(/create trigger trg_financial_entries_imutavel/);
    for (const field of ["amount_cents", "account_id", "direction", "entry_date"]) {
      expect(block, `${field} precisa estar protegido depois de pago`).toMatch(
        new RegExp(`new\\.${field}\\s+is distinct from old\\.${field}`),
      );
    }
  });
});

describe("invariant 4 — the commission is frozen on inclusion", () => {
  const body = bodyOfFunction("fn_finalizar_comanda");

  it("the percentage lives in the ITEM", () => {
    expect(block).toMatch(/commission_percent numeric\(5, 2\) not null/);
    expect(body).toMatch(/v_item\.commission_percent/);
  });

  it("the finalization DOES NOT consult the rule — changing today does not change what was agreed yesterday", () => {
    expect(body).not.toMatch(/from\s+public\.commission_rules/i);
  });

  it("focuses on the ITEM, never on the command discount", () => {

    expect(body).toMatch(/v_item\.total_cents \* v_item\.commission_percent/);
  });
});

describe("invariant 5 — numbering does not restart", () => {
  it("is by organization and monotonic", () => {
    expect(block).toMatch(/create unique index if not exists sales_org_numero_key/);
    expect(block).toMatch(/coalesce\(max\(number\), 0\) \+ 1/);
  });
});

describe("the finishing", () => {
  const body = bodyOfFunction("fn_finalizar_comanda");

  it("locks the line — without this, two calls generate double launch", () => {


    expect(body).toMatch(/from public\.sales[\s\S]{0,120}for update\s*;/i);
  });

  it("is idempotent: command already completed returns the same outcome, without error", () => {
    expect(body).toMatch(/ja_finalizada/);
  });

  it("decline payment method WITHOUT an account instead of choosing one", () => {
    expect(body).toMatch(/forma_sem_conta/);
  });

  it("does not undo a canceled or missed appointment when billing", () => {
    expect(body).toMatch(/status not in \('cancelled', 'no_show'\)/);
  });

  it("finishing REQUIRES payment method — at CHECK, not just at the function", () => {
    expect(block).toMatch(/constraint sales_finalizada_tem_forma/);
  });
});
