import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

/** Uma exceção só existe com razão escrita — entrada sem razão é dívida muda. */
interface Excecao {
  readonly fn: string;
  readonly razao: string;
}

const SEM_CONFERENCIA_PERMITIDO: readonly Excecao[] = [
  {
    fn: "fn_support_write_allowed(p_org uuid)",
    razao:
      "Ela não CONCEDE nada — só pode tirar. É usada exclusivamente como policy " +
      "RESTRITIVA (`create policy ... as restrictive`, baseline ~18471), que no Postgres " +
      "soma-se por AND às permissivas: devolver `true` deixa a decisão inteira com a " +
      "policy de tenant, que continua exigindo pertencimento. Conferir membership aqui " +
      "não fecharia porta nenhuma, e trocaria o assunto da função: ela responde 'a sessão " +
      "de SUPORTE em curso permite escrever nesta organização?', e para isso já filtra por " +
      "auth.uid() através de fn_support_context(). O `true` quando a org do argumento " +
      "difere da org da sessão é deliberado — fora da org sob suporte, esta restrição não " +
      "tem o que dizer.",
  },
  {
    fn: "fn_colegas_podem_mexer_na_agenda(p_org uuid)",
    razao:
      "Leitor `stable` de UM booleano de configuração da própria organização — " +
      "não escreve e não devolve dado de negócio. É a fonte única do 'ausente = " +
      "ligada' para os dois lados: o núcleo (`fn_appointment_change_core`) a " +
      "consulta DEPOIS de conferir o pertencimento, e a rota " +
      "`app/api/v1/agenda/agendamentos/_handler.ts` já resolveu a organização " +
      "pelo guard da sessão (requireRole) antes de perguntar. Repetir a " +
      "conferência aqui não fecharia porta: o que ela revela a mais é um bit — " +
      "se aquela organização desligou a opção.",
  },
];

interface Fn {
  readonly assinatura: string;
  readonly confere: boolean;
}

function varrer(): Fn[] {
  const out = sql(`
    with todas as (
      select p.oid,
             p.proname,
             coalesce(p.prosrc, '') as src,
             p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as assinatura,
             (p.prosecdef
              and has_function_privilege('authenticated', p.oid, 'EXECUTE')
              and pg_get_function_arguments(p.oid) ~* '(^|,) *[a-z_]*org[a-z_]* +uuid'
             ) as na_forma_do_risco
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
    )
    select f.assinatura,
           f.proname,
           (f.src ~* '(fn_user_org_ids|caller_not_authorized)'
            or (f.src ~* 'user_organizations' and f.src ~* 'auth[.]uid[(][)]'))::int,
           f.na_forma_do_risco::int,
           coalesce(string_agg(distinct g.proname, ','), '')
      from todas f
      left join todas g
        on g.oid <> f.oid
       and f.src ~ ('(^|[^a-z0-9_])' || g.proname || '([^a-z0-9_]|$)')
     group by f.assinatura, f.proname, f.src, f.na_forma_do_risco
     order by 1;
  `);

  interface Bruta {
    readonly assinatura: string;
    readonly proname: string;
    readonly direto: boolean;
    readonly naForma: boolean;
    readonly chama: string[];
  }

  const brutas: Bruta[] = out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const c = l.split("|");
      return {
        assinatura: c[0] ?? "",
        proname: c[1] ?? "",
        direto: c[2] === "1",
        naForma: c[3] === "1",
        chama: (c[4] ?? "").split(",").filter(Boolean),
      };
    });

  const protegidos = new Set(brutas.filter((b) => b.direto).map((b) => b.proname));
  for (;;) {
    const antes = protegidos.size;
    for (const b of brutas) {
      if (protegidos.has(b.proname)) continue;
      if (b.chama.some((n) => protegidos.has(n))) protegidos.add(b.proname);
    }
    if (protegidos.size === antes) break;
  }

  return brutas
    .filter((b) => b.naForma)
    .map((b) => ({ assinatura: b.assinatura, confere: protegidos.has(b.proname) }));
}

const FUNCOES = varrer();
const PERMITIDAS = new Set(SEM_CONFERENCIA_PERMITIDO.map((e) => e.fn));

describe("0149 em varredura — definer com org no argumento confere quem chamou", () => {
  it("CONTROLE: a varredura ACHA funções — se zerar, o resto do arquivo não prova nada", () => {
    expect(FUNCOES.length).toBeGreaterThan(0);
  });

  it("CONTROLE: as duas funções da 0149 estão no alcance da varredura e conferem", () => {
    const nomes = FUNCOES.filter((f) => f.confere).map((f) => f.assinatura.split("(")[0]);
    expect(nomes).toContain("emit_event");
    expect(nomes).toContain("retrieve_top_k_chunks");
  });

  it("CONTROLE: a conferência POR DELEGAÇÃO é reconhecida", () => {
    const protegidas = FUNCOES.filter((f) => f.confere).map((f) => f.assinatura.split("(")[0]);
    expect(protegidas).toContain("fn_log_event");
    expect(protegidas).toContain("fn_role_at_least");
  });

  it("⛔ toda definer alcançável com org no argumento confere o pertencimento", () => {
    const faltando = FUNCOES.filter((f) => !f.confere && !PERMITIDAS.has(f.assinatura)).map(
      (f) => f.assinatura,
    );
    expect(
      faltando,
      `Função SECURITY DEFINER alcançável por 'authenticated' que recebe a organização\n` +
        `por argumento e NÃO confere de qual organização é quem chamou. Rodando como dono,\n` +
        `ela passa por cima da RLS: um usuário logado no tenant A a chama com o id do\n` +
        `tenant B.\n\n` +
        `O conserto é o da migration 0149 — conferir com fn_user_org_ids() e recusar com\n` +
        `caller_not_authorized_for_org. Se houver motivo real para não conferir, declare em\n` +
        `SEM_CONFERENCIA_PERMITIDO deste arquivo COM a razão escrita:\n  ` +
        faltando.join("\n  "),
    ).toEqual([]);
  });

  it("a allowlist não guarda função que já não existe (ou que já foi corrigida)", () => {
    const vivas = new Set(FUNCOES.filter((f) => !f.confere).map((f) => f.assinatura));
    const mortas = SEM_CONFERENCIA_PERMITIDO.filter((e) => !vivas.has(e.fn)).map((e) => e.fn);
    expect(
      mortas,
      `Exceção que virou peso morto — REMOVA-A da lista:\n  ${mortas.join("\n  ")}`,
    ).toEqual([]);
  });

  it("toda entrada da allowlist explica o porquê", () => {
    const mudas = SEM_CONFERENCIA_PERMITIDO.filter((e) => e.razao.trim().length < 40).map(
      (e) => e.fn,
    );
    expect(mudas).toEqual([]);
  });
});
