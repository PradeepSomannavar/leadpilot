import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

/** Nome único para a sonda, para nunca colidir com função de verdade. */
const SONDA = "fn_sonda_definer_nasce_exposta";

function blocoDaVarredura(): string {
  const texto = readFileSync(BASELINE, "utf8");
  const cabecalho = /^-- ---- VARREDURA anon:/m.exec(texto);
  if (cabecalho === null) {
    throw new Error(
      "bloco da varredura de anon não encontrado em supabase/baseline.sql " +
        "(cabeçalho '-- ---- VARREDURA anon:'). Ele foi removido ou renomeado?",
    );
  }
  const daiPraFrente = texto.slice(cabecalho.index);
  const doBlock = /do \$\$[\s\S]*?end \$\$;/.exec(daiPraFrente);
  if (doBlock === null) {
    throw new Error(
      "cabeçalho da varredura existe mas o bloco `do $$ … end $$;` não — " +
        "o corpo da cura foi esvaziado e só o comentário sobrou.",
    );
  }
  return doBlock[0];
}

function privilegio(role: string, assinatura: string): boolean {
  return sql(`select has_function_privilege('${role}', '${assinatura}', 'EXECUTE');`) === "t";
}

function criaSonda(): string {
  sql(`
    drop function if exists public.${SONDA}(uuid);
    create function public.${SONDA}(p_org uuid) returns integer
      language sql security definer as $fn$ select 1 $fn$;
  `);
  return `public.${SONDA}(uuid)`;
}

function derrubaSonda(): void {
  sql(`drop function if exists public.${SONDA}(uuid);`);
}

describe("definer nova em public nasce exposta a anon, e a varredura cura", () => {
  it("definer criada AGORA nasce com EXECUTE para anon (o mecanismo, não o catálogo)", () => {
    const sonda = criaSonda();
    try {
      expect(
        privilegio("anon", sonda),
        "definer nova NÃO nasceu exposta a anon — se isto passou a ser verdade " +
          "de propósito (o default ACL foi corrigido na origem), o bloco de " +
          "varredura do baseline virou redundante e este arquivo precisa ser " +
          "reescrito; se não, o instrumento está cego.",
      ).toBe(true);
      expect(privilegio("authenticated", sonda)).toBe(true);
      expect(privilegio("service_role", sonda)).toBe(true);
    } finally {
      derrubaSonda();
    }
  });

  it("a varredura do baseline tira anon da função nova e devolve authenticated/service_role", () => {
    const sonda = criaSonda();
    try {
      expect(privilegio("anon", sonda)).toBe(true);

      // Roda o bloco EXTRAÍDO do baseline — não uma cópia digitada aqui.
      sql(blocoDaVarredura());

      expect(
        privilegio("anon", sonda),
        "a varredura do baseline não removeu EXECUTE de anon numa definer nova " +
          "de public. As duas origens de EXECUTE pedem revokes diferentes: o " +
          "grant DIRETO a anon (que `revoke from public` não remove) e o grant a " +
          "PUBLIC (que `revoke from anon` não remove).",
      ).toBe(false);
      expect(
        privilegio("authenticated", sonda),
        "a varredura tirou EXECUTE de authenticated junto — as policies de RLS " +
          "são avaliadas com o papel de quem consulta; isso quebra leitura logada.",
      ).toBe(true);
      expect(
        privilegio("service_role", sonda),
        "a varredura tirou EXECUTE de service_role junto — a ingestão para.",
      ).toBe(true);
    } finally {
      derrubaSonda();
    }
  });

  it("depois da varredura, a leitura logada sob RLS continua funcionando", () => {
    sql(blocoDaVarredura());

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

    const lidoSobRls = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
      select count(*) from public.contacts where organization_id = '${ORG}';
    `)
      .split("\n")
      .at(-1);
    expect(lidoSobRls, "leitura sob RLS com papel authenticated parou de funcionar").toBe("1");

    const orgsDoHelper = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${USER}"}', false);
      select count(*) from public.fn_user_org_ids();
    `)
      .split("\n")
      .at(-1);
    expect(
      orgsDoHelper,
      "fn_user_org_ids() deixou de ser chamável por authenticated — toda policy " +
        "que a usa passa a barrar tudo",
    ).toBe("1");
  });
});
