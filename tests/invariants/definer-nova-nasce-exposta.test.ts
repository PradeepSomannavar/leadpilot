import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");


const PROBE = "fn_sonda_definer_nasce_exposta";

function blockOfScan(): string {
  const text = readFileSync(BASELINE, "utf8");
  const header = /^-- ---- VARREDURA anon:/m.exec(text);
  if (header === null) {
    throw new Error(
      "bloco da varredura de anon não encontrado em supabase/baseline.sql " +
        "(cabeçalho '-- ---- VARREDURA anon:'). Ele foi removido ou renomeado?",
    );
  }
  const thenToFront = text.slice(header.index);
  const ofBlock = /do \$\$[\s\S]*?end \$\$;/.exec(thenToFront);
  if (ofBlock === null) {
    throw new Error(
      "cabeçalho da varredura existe mas o bloco `do $$ … end $$;` não — " +
        "o corpo da cura foi esvaziado e só o comentário sobrou.",
    );
  }
  return ofBlock[0];
}

function privilege(role: string, signature: string): boolean {
  return sql(`select has_function_privilege('${role}', '${signature}', 'EXECUTE');`) === "t";
}

function createsProbe(): string {
  sql(`
    drop function if exists public.${PROBE}(uuid);
    create function public.${PROBE}(p_org uuid) returns integer
      language sql security definer as $fn$ select 1 $fn$;
  `);
  return `public.${PROBE}(uuid)`;
}

function dropsProbe(): void {
  sql(`drop function if exists public.${PROBE}(uuid);`);
}

describe("a new definer function in public is born exposed to anon, and the scan fixes it", () => {
  it("definer created NOW is born with EXECUTE for anon (the engine, not the catalog)", () => {
    const probe = createsProbe();
    try {
      expect(
        privilege("anon", probe),
        "definer nova NÃO nasceu exposta a anon — se isto passou a ser verdade " +
          "de propósito (o default ACL foi corrigido na origem), o bloco de " +
          "varredura do baseline virou redundante e este arquivo precisa ser " +
          "reescrito; se não, o instrumento está cego.",
      ).toBe(true);
      expect(privilege("authenticated", probe)).toBe(true);
      expect(privilege("service_role", probe)).toBe(true);
    } finally {
      dropsProbe();
    }
  });

  it("the baseline scan removes anon from the new role and returns authenticated/service_role", () => {
    const probe = createsProbe();
    try {
      expect(privilege("anon", probe)).toBe(true);


      sql(blockOfScan());

      expect(
        privilege("anon", probe),
        "a varredura do baseline não removeu EXECUTE de anon numa definer nova " +
          "de public. As duas origens de EXECUTE pedem revokes diferentes: o " +
          "grant DIRETO a anon (que `revoke from public` não remove) e o grant a " +
          "PUBLIC (que `revoke from anon` não remove).",
      ).toBe(false);
      expect(
        privilege("authenticated", probe),
        "a varredura tirou EXECUTE de authenticated junto — as policies de RLS " +
          "são avaliadas com o papel de quem consulta; isso quebra leitura logada.",
      ).toBe(true);
      expect(
        privilege("service_role", probe),
        "a varredura tirou EXECUTE de service_role junto — a ingestão para.",
      ).toBe(true);
    } finally {
      dropsProbe();
    }
  });

  it("after scanning, reading logged under RLS continues to work", () => {
    sql(blockOfScan());

    const ORG = "dddddddd-0000-4000-8000-000000000189";
    const USER = "dddddddd-1111-4000-8000-000000000189";
    sql(`
      insert into auth.users (id, email) values ('${USER}', 'p189@invariant.test')
        on conflict do nothing;
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'p189-inv', 'P189 Invariant', 'P189') on conflict do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at)
        values ('${USER}', '${ORG}', 'admin', now()) on conflict do nothing;
      insert into public.contacts (id, organization_id, display_name)
        values ('dddddddd-3333-4000-8000-000000000189', '${ORG}', 'P189 Contact')
        on conflict do nothing;
    `);

    const readUnderRls = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
      select count(*) from public.contacts where organization_id = '${ORG}';
    `)
      .split("\n")
      .at(-1);
    expect(readUnderRls, "leitura sob RLS com papel authenticated parou de funcionar").toBe("1");

    const orgsOfHelper = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
      select count(*) from public.fn_user_org_ids();
    `)
      .split("\n")
      .at(-1);
    expect(
      orgsOfHelper,
      "fn_user_org_ids() deixou de ser chamável por authenticated — toda policy " +
        "que a usa passa a barrar tudo",
    ).toBe("1");
  });
});
