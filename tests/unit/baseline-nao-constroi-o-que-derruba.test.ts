import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SQL = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");

type Stores = "nenhuma" | "existencia" | "condicao";

interface Pair {
  nome: string;
  linhaDaCriacao: number;
  linhaDoDrop: number;
  guarda: Stores;
}

interface Incident {
  chave: string;
  nomeProprio: string;
  pos: number;
}

const QUEBRAS_BY_TEXT = new Map<string, number[]>();
function rowOf(sql: string, post: number): number {
  let quebras = QUEBRAS_BY_TEXT.get(sql);
  if (!quebras) {
    quebras = [];
    for (let i = sql.indexOf("\n"); i !== -1; i = sql.indexOf("\n", i + 1)) quebras.push(i);
    QUEBRAS_BY_TEXT.set(sql, quebras);
  }
  let bottom = 0;
  let alto = quebras.length;
  while (bottom < alto) {
    const medium = (bottom + alto) >> 1;
    if (quebras[medium]! < post) bottom = medium + 1;
    else alto = medium;
  }
  return bottom + 1;
}


function blockOfIn(sql: string, post: number): { tag: string; corpo: string; inicio: number } | null {
  let find: { tag: string; corpo: string; inicio: number } | null = null;
  for (const m of sql.matchAll(/^\s*do\s+(\$[a-z_]*\$)/gim)) {
    const start = m.index! + m[0].length;
    if (start > post) break;
    const tag = m[1]!;
    const end = sql.indexOf(tag, start);
    if (end !== -1 && end < post) continue;
    find = { tag: tag.toLowerCase(), corpo: sql.slice(start, end === -1 ? sql.length : end), inicio: start };
  }
  return find;
}

function faixasOfIf(body: string): Array<{ condicao: string; inicio: number; fim: number }> {
  const brands = [...body.matchAll(/\bend\s+if\b|(?<!\bend\s{1,10})\bif\b/gi)];
  const stack: number[] = [];
  const faixas: Array<{ condicao: string; inicio: number; fim: number }> = [];
  for (const m of brands) {
    if (!/^end/i.test(m[0])) {
      const rest = body.slice(m.index! + m[0].length);
      const until = rest.search(/;/);
      const then = rest.search(/\bthen\b/i);
      if (then === -1 || (until !== -1 && until < then)) continue;
    }
    if (/^end/i.test(m[0])) {
      const start = stack.pop();
      if (start !== undefined) {
        const afterOfThen = body.slice(start).match(/\bthen\b/i);
        faixas.push({
          condicao: afterOfThen ? body.slice(start, start + afterOfThen.index!).toLowerCase() : "",
          inicio: start,
          fim: m.index! + m[0].length,
        });
      }
    } else {
      stack.push(m.index!);
    }
  }
  return faixas;
}

function storesIn(sql: string, post: number, nameOwn: string): Stores {
  const block = blockOfIn(sql, post);
  if (!block) return "nenhuma";
  const postInBody = post - block.inicio;
  const cercando = faixasOfIf(block.corpo).filter((f) => f.inicio < postInBody && postInBody < f.fim);
  if (cercando.length === 0) {
    return /exception\s+when\s+duplicate_object/i.test(block.corpo) ? "existencia" : "nenhuma";
  }
  return cercando.every((f) => f.condicao.includes(nameOwn.toLowerCase())) ? "existencia" : "condicao";
}

function incidents(sql: string, rx: RegExp, key: (m: RegExpMatchArray) => [string, string]): Incident[] {
  return [...sql.matchAll(rx)].map((m) => {
    const [k, nameOwn] = key(m);
    return { chave: k.toLowerCase(), nomeProprio: nameOwn.toLowerCase(), pos: m.index! };
  });
}

function pairs(sql: string, drops: Incident[], creations: Incident[], recriacoes: Incident[]): Pair[] {
  const lastDrop = new Map<string, number>();
  for (const d of [...drops].sort((a, b) => a.pos - b.pos)) lastDrop.set(d.chave, d.pos);
  const achados: Pair[] = [];
  for (const [key, postDrop] of lastDrop) {
    if (recriacoes.some((r) => r.chave === key && r.pos > postDrop)) continue;
    for (const c of creations.filter((c) => c.chave === key && c.pos < postDrop)) {
      achados.push({
        nome: key,
        linhaDaCriacao: rowOf(sql, c.pos),
        linhaDoDrop: rowOf(sql, postDrop),
        guarda: storesIn(sql, c.pos, c.nomeProprio),
      });
    }
  }
  return achados;
}

const name = (m: RegExpMatchArray): [string, string] => [m[1]!, m[1]!];
const nameInTable = (m: RegExpMatchArray): [string, string] => [`${m[1]} on ${m[2]}`, m[1]!];

function creationsOfIndex(sql: string): Incident[] {
  return incidents(sql, /create (?:unique )?index (?:concurrently )?(?:if not exists )?"?([a-z0-9_]+)"?(?=\s|$)/gi, name);
}

function pairsOfIndex(sql: string): Pair[] {
  const creations = creationsOfIndex(sql);
  const drops = incidents(sql, /drop index (?:concurrently )?(?:if exists )?(?:"?public"?\.)?"?([a-z0-9_]+)"?/gi, name);
  return pairs(sql, drops, creations, creations);
}


function pairsOfConstraint(sql: string): Pair[] {
  const drops = incidents(sql, /drop constraint (?:if exists )?"?([a-z0-9_]+)"?/gi, name);
  const creations = incidents(sql, /add constraint\s+"?([a-z0-9_]+)"?\s+(?:unique|primary key|exclude)\b/gi, name);
  const recriacoes = [
    ...incidents(sql, /add constraint\s+"?([a-z0-9_]+)"?(?=\s)/gi, name),
    ...creationsOfIndex(sql),
  ];
  return pairs(sql, drops, creations, recriacoes);
}

const TARGET_OF_POLICY = String.raw`"?([a-z0-9_]+)"?\s+on\s+(?:"?[a-z0-9_]+"?\s*\.\s*)?"?([a-z0-9_]+)"?(?![\w".])`;


function policiesInLoop(sql: string, verbo: "create" | "drop"): Incident[] {
  const achadas: Incident[] = [];
  const loop = /foreach\s+\w+\s+in\s+array\s+(?:array\s*)?\[([^\]]*)\]\s*loop([\s\S]*?)end\s+loop/gi;
  const command =
    verbo === "create"
      ? /create policy\s+([a-z0-9_]*)%s([a-z0-9_]*)\s+on\s+public\.%I/gi
      : /drop policy\s+(?:if exists\s+)?([a-z0-9_]*)%s([a-z0-9_]*)\s+on\s+public\.%I/gi;
  for (const m of sql.matchAll(loop)) {
    const tables = [...m[1]!.matchAll(/'([a-z0-9_]+)'/g)].map((t) => t[1]!);
    const startOfBody = m.index! + m[0].indexOf(m[2]!);
    for (const f of m[2]!.matchAll(command)) {
      for (const t of tables) {
        const nameOfPolicy = `${f[1]}${t}${f[2]}`;
        achadas.push({ chave: `${nameOfPolicy} on ${t}`, nomeProprio: nameOfPolicy, pos: startOfBody + f.index! });
      }
    }
  }
  return achadas;
}

function policiesInLoopOfCatalog(sql: string, verbo: "create" | "drop"): Incident[] {
  const achadas: Incident[] = [];
  const loop = /\bfor\s+(\w+)\s+in\s+(?=[\s\S]{0,2000}?\bselect\b)([\s\S]*?)\bloop\b([\s\S]*?)end\s+loop/gi;
  const command =
    verbo === "create"
      ? /create policy\s+((?:[a-z0-9_]|%s)+)\s+on\s+public\.%I/gi
      : /drop policy\s+(?:if exists\s+)?((?:[a-z0-9_]|%s)+)\s+on\s+public\.%I/gi;
  for (const m of sql.matchAll(loop)) {
    const variable = m[1]!;
    const body = m[3]!;
    const startOfBody = m.index! + m[0].lastIndexOf(body);
    for (const f of body.matchAll(command)) {
      const nameOfPolicy = f[1]!.replaceAll("%s", `<${variable}>`);
      achadas.push({
        chave: `${nameOfPolicy} on <catálogo:${variable}>`,
        nomeProprio: nameOfPolicy,
        pos: startOfBody + f.index!,
      });
    }
  }
  return achadas;
}

function creationsOfPolicy(sql: string): Incident[] {
  return [
    ...incidents(sql, new RegExp(String.raw`create policy\s+` + TARGET_OF_POLICY, "gi"), nameInTable),
    ...policiesInLoop(sql, "create"),
    ...policiesInLoopOfCatalog(sql, "create"),
  ];
}

function pairsOfPolicy(sql: string): Pair[] {
  const creations = creationsOfPolicy(sql);
  const drops = [
    ...incidents(sql, new RegExp(String.raw`drop policy\s+(?:if exists\s+)?` + TARGET_OF_POLICY, "gi"), nameInTable),
    ...policiesInLoop(sql, "drop"),
    ...policiesInLoopOfCatalog(sql, "drop"),
  ];
  return pairs(sql, drops, creations, creations);
}

const TARGET_OF_TRIGGER = String.raw`"?([a-z0-9_]+)"?[\s\S]{0,240}?\son\s+(?:"?[a-z0-9_]+"?\s*\.\s*)?"?([a-z0-9_]+)"?(?![\w".])`;

function creationsOfTrigger(sql: string): Incident[] {
  return incidents(
    sql,
    new RegExp(String.raw`create\s+(?:or\s+replace\s+)?trigger\s+` + TARGET_OF_TRIGGER, "gi"),
    nameInTable,
  );
}

function pairsOfTrigger(sql: string): Pair[] {
  const creations = creationsOfTrigger(sql);
  const drops = incidents(
    sql,
    new RegExp(String.raw`drop\s+trigger\s+(?:if\s+exists\s+)?` + TARGET_OF_TRIGGER, "gi"),
    nameInTable,
  );
  return pairs(sql, drops, creations, creations);
}

interface GrantTransient {
  chave: string;
  linhaDoGrant: number;

  linhaDoRevoke: number;
  maiorJanela: { grant: number; revoke: number; distancia: number };
}

function objectCanonical(bruto: string): string {
  return bruto
    .replace(/"/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/^(?:tables?|functions?|sequences?|schemas?)\s+/, "")
    .replace(/^public\./, "");
}

function concessoesTransitorias(sql: string): GrantTransient[] {
  const withoutComments = sql.replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
  const history = new Map<string, { tipo: "grant" | "revoke"; linha: number }[]>();
  for (const m of withoutComments.matchAll(/\b(grant|revoke)\b[^;]*;/gi)) {
    const text = m[0].replace(/\s+/g, " ");
    if (/alter\s+default\s+privileges/i.test(text)) continue;
    const target = /\bon\s+([\s\S]*?)\s+(?:to|from)\s+([\s\S]*)$/i.exec(text.replace(/;\s*$/, ""));
    if (!target) continue;
    const object = objectCanonical(target[1]!);
    for (const role of target[2]!.toLowerCase().split(",").map((x) => x.replace(/"/g, "").trim())) {
      if (role !== "anon" && role !== "public" && role !== "service_role") continue;
      const key = `${object} :: ${role}`;
      history.set(key, [
        ...(history.get(key) ?? []),
        { tipo: m[1]!.toLowerCase() as "grant" | "revoke", linha: rowOf(sql, m.index!) },
      ]);
    }
  }
  const achadas: GrantTransient[] = [];
  for (const [key, seq] of history) {
    const last = seq[seq.length - 1]!;
    if (last.tipo !== "revoke") continue;
    const first = seq.find((x) => x.tipo === "grant");
    if (!first) continue;
    let maiorWindow = { grant: first.linha, revoke: last.linha, distancia: -1 };
    for (const g of seq.filter((x) => x.tipo === "grant")) {
      const next = seq.find((x) => x.tipo === "revoke" && x.linha > g.linha);
      if (!next) continue;
      const distancia = next.linha - g.linha;
      if (distancia > maiorWindow.distancia) {
        maiorWindow = { grant: g.linha, revoke: next.linha, distancia };
      }
    }
    if (maiorWindow.distancia < 0) continue;
    achadas.push({ chave: key, linhaDoGrant: first.linha, linhaDoRevoke: last.linha, maiorJanela: maiorWindow });
  }
  return achadas.sort((a, b) => a.chave.localeCompare(b.chave));
}

const CONCESSOES_ACCEPTED = new Map<string, string>([
  [
    "ai_budgets :: anon",
    "O snapshot concede ALL e o bloco da 0160 + a companheira revogam I/U/D/T (só o serviço escreve " +
      "orçamento; o T saiu na #2258 — não passa pela RLS e nenhum consumidor o usa). Estreitar mais mudaria o " +
      "ACL FINAL: a chave anon fica com SELECT/REFERENCES/TRIGGER, e o SELECT é lido pelo PostgREST; a " +
      "revogação acompanha o grant desde a #2255.",
  ],
  [
    "api_audit_log :: anon",
    "O snapshot concede SELECT/INSERT/REFERENCES/TRIGGER/TRUNCATE e a 0258 revoga U/D/T. O bloco fica no fim " +
      "por ser a fonte do contrato (extraído por rótulo pelo invariante); a companheira ao lado do grant tira " +
      "o TRUNCATE desde já — o único desses que a RLS não alcança (issue #2255).",
  ],
  [
    "api_audit_log :: service_role",
    "O snapshot concede TRUNCATE a service_role e a 0258 revoga U/D/T; a companheira cobre service_role desde " +
      "a #2258 — era a única janela de 20 mil linhas que a cerca não via. O bloco continua a fonte do " +
      "contrato.",
  ],
  [
    "lgpd_requests :: anon",
    "O snapshot concede ALL e a 0672 revoga I/U/D/T de anon e authenticated: a escrita do pedido de dados é " +
      "do servidor (webhook, workers e aprovação, todos com a chave de serviço). A revogação mora colada no " +
      "grant desde a mesma migration; estreitar o grant mudaria o ACL FINAL (SELECT/REFERENCES/TRIGGER ficam).",
  ],
  [
    "idempotency_keys :: anon",
    "O snapshot concede ALL e o hardening revoga TRUNCATE (que a RLS não alcança). Estreitar a concessão " +
      "mudaria o ACL FINAL " +
      "(REFERENCES/TRIGGER nas duas majors, MAINTAIN no pg17), e o invariante " +
      "organizacoes-recibo-confiavel prova o contrato final com TRUNCATE negado. A revogação passou a " +
      "acompanhar a concessão (issue #2251): a forma fica, com esta justificativa, e a janela some.",
  ],
]);

function textOfPolicy(sql: string, post: number): string {
  const withoutComment = sql.slice(post).replace(/--[^\n]*/g, "");
  const end = withoutComment.indexOf(";");
  return withoutComment
    .slice(0, end === -1 ? withoutComment.length : end)
    .replace(/"/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function redefinicoesIntermediarias(sql: string): string[] {
  const byKey = new Map<string, Incident[]>();
  for (const c of incidents(sql, new RegExp(String.raw`create policy\s+` + TARGET_OF_POLICY, "gi"), nameInTable)) {
    byKey.set(c.chave, [...(byKey.get(c.chave) ?? []), c]);
  }
  const achadas: string[] = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    const endLocal = list[list.length - 1]!;
    for (const c of list.slice(0, -1)) {
      if (storesIn(sql, c.pos, c.nomeProprio) !== "nenhuma") continue;
      if (textOfPolicy(sql, c.pos) !== textOfPolicy(sql, endLocal.pos)) {
        achadas.push(`${key}: linha ${rowOf(sql, c.pos)} difere da final na linha ${rowOf(sql, endLocal.pos)}`);
      }
    }
  }
  return achadas;
}

function proibidos(achados: Pair[]): string[] {
  return achados
    .filter((p) => p.guarda !== "condicao")
    .map((p) => `${p.nome}: criado na linha ${p.linhaDaCriacao}, derrubado na ${p.linhaDoDrop}`);
}

const names = (achados: Pair[]) => [...new Set(achados.map((p) => p.nome))].sort();
const namesProibidos = (achados: Pair[]) => names(achados.filter((p) => p.guarda !== "condicao"));

const SINTETICO = `
CREATE UNIQUE INDEX IF NOT EXISTS "velho_idx" ON "public"."t" USING "btree" ("a") WHERE "ativo";

DO $baseline_guard$ BEGIN
IF NOT EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'velha_uk' AND conrelid = '"public"."t"'::regclass)
   AND to_regclass('"public"."velha_uk"') IS NULL THEN
ALTER TABLE ONLY "public"."t"
    ADD CONSTRAINT "velha_uk" UNIQUE ("a", "b");
END IF; END $baseline_guard$;

ALTER TABLE ONLY "public"."t"
    ADD CONSTRAINT "velha_pk" PRIMARY KEY ("a");

alter table public.t add constraint velha_ex exclude using gist (a with =);

alter table public.t add constraint vira_indice unique (c);

DO $baseline_guard$ BEGIN
IF NOT EXISTS (SELECT 1 FROM pg_policy
                WHERE polname = 'velha_pol' AND polrelid = '"public"."t"'::regclass) THEN
CREATE POLICY "velha_pol" ON "public"."t" USING (true);
END IF; END $baseline_guard$;

create policy "mesmo_nome" on public.outra using (true);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'outra_uk') then
    create unique index if not exists cond_idx on public.t (a);
  end if;
end$$;

create policy "depois_de_end_colado" on public.t using (true);

do $$ begin create policy pol_sem_if on public.t using (true); end $$;

do $$
begin
  if to_regclass('public.outra') is not null then
    perform 1;
  end if;
  create policy pol_fora_do_if on public.t using (true);
end $$;

do $$ begin
  create policy pol_duplicate_object on public.t using (true);
exception when duplicate_object then null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['tab_a', 'tab_b'] loop
    execute format('drop policy if exists tenant_isolation_%s_all on public.%I', t, t);
    execute format('create policy tenant_isolation_%s_all on public.%I for all using (true)', t, t);
  end loop;
end $$;

drop policy if exists "sel_larga" on public.t;
create policy "sel_larga" on public.t for select using (true);

drop policy if exists "sel_igual" on public.t;
create policy "sel_igual" on public.t for select using (dono = auth.uid());

-- trigger criado e derrubado adiante sem recriação: par proibido
create trigger "trg_velho" after update on public.t for each row execute function public.f();
-- trigger com o MESMO nome em outra tabela: a chave é nome + tabela
create trigger trg_mesmo after update on public.t for each row execute function public.f();
create trigger trg_mesmo after update on public.outra for each row execute function public.f();
-- par drop+create: substituição, permitido
drop trigger if exists trg_par on public.t;
create trigger trg_par before update on public.t for each row execute function public.f();
-- criação guardada pela existência do próprio trigger
do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_guardado') then
    create trigger trg_guardado after insert on public.t for each row execute function public.f();
  end if;
end $$;

-- concessão a anon revogada adiante: transitória (proibida)
grant all on table public.t2 to anon;
-- revogação antes da concessão: estado final concedido (permitida)
revoke all on table public.t3 from anon;
grant all on table public.t3 to anon;
-- as MESMAS pontas em grafias diferentes: o canônico tem de casar (issue #2251)
grant all on table public.t5 to anon;
grant all on t6 to anon;
-- re-grant no meio: cada concessão tem a SUA janela até a revogação seguinte
grant all on table public.t7 to anon;
revoke all on table public.t7 from anon;
grant all on table public.t7 to anon;

-- ---- apêndice (migration 9999) ----
drop index if exists public.velho_idx;
drop index if exists public.cond_idx;
alter table public.t drop constraint if exists velha_uk;
alter table public.t drop constraint velha_pk;
alter table public.t drop constraint if exists velha_ex;
alter table public.t drop constraint vira_indice;
create unique index if not exists vira_indice on public.t (c);
alter table public.t drop constraint if exists redefinida_uk;
alter table public.t add constraint redefinida_uk unique (b);
drop policy if exists velha_pol on public.t;
drop policy if exists "mesmo_nome" on public.t;
drop policy if exists depois_de_end_colado on public.t;
drop policy if exists pol_sem_if on public.t;
drop policy if exists pol_fora_do_if on public.t;
drop policy if exists pol_duplicate_object on public.t;
drop policy if exists tenant_isolation_tab_a_all on public.tab_a;
drop policy if exists "sel_larga" on public.t;
create policy "sel_larga" on public.t for select using (dono = auth.uid());
drop policy if exists "sel_igual" on public.t;
create policy "sel_igual" on public.t for select using (dono = auth.uid());
drop trigger if exists trg_velho on public.t;
drop trigger if exists trg_mesmo on public.t;
drop trigger if exists trg_guardado on public.t;
revoke all on table public.t2 from anon;
revoke truncate on public.t5 from anon;
revoke all on public.t6 from anon;
revoke truncate on public.t7 from anon;
`;

describe("the instrument, against known forms", () => {
  it("index: finds the unconditional creation and spares the conditional", () => {
    expect(proibidos(pairsOfIndex(SINTETICO))).toEqual([
      expect.stringMatching(/^velho_idx: criado na linha 2, derrubado na \d+$/),
    ]);
    expect(pairsOfIndex(SINTETICO).find((p) => p.nome === "cond_idx")?.guarda).toBe("condicao");
  });

  it("constraint: the ruler sees UNIQUE, PRIMARY KEY and EXCLUDE, with drop with or without if exists", () => {
    expect(names(pairsOfConstraint(SINTETICO))).toEqual(expect.arrayContaining(["velha_ex", "velha_pk", "velha_uk"]));
  });

  it("Existence guard is not a condition: neither the dump nor the exception when duplicate_object", () => {
    expect(pairsOfConstraint(SINTETICO).find((p) => p.nome === "velha_uk")?.guarda).toBe("existencia");
    expect(pairsOfPolicy(SINTETICO).find((p) => p.nome === "pol_duplicate_object on t")?.guarda).toBe("existencia");
  });

  it("constraint: returning as a single index of the same name is redefinition, and drop + add too", () => {
    const achados = names(pairsOfConstraint(SINTETICO));
    expect(achados).not.toContain("vira_indice");
    expect(achados).not.toContain("redefinida_uk");
  });

  it("policy: house name AND table", () => {
    const achados = namesProibidos(pairsOfPolicy(SINTETICO));
    expect(achados).toContain("velha_pol on t");
    expect(achados).not.toContain("mesmo_nome on outra");
  });

  it("a closed block with end$$ pasted does not hide what comes after it", () => {
    expect(namesProibidos(pairsOfPolicy(SINTETICO))).toContain("depois_de_end_colado on t");
  });

  it("do without if none is not conditional", () => {
    expect(pairsOfPolicy(SINTETICO).find((p) => p.nome === "pol_sem_if on t")?.guarda).toBe("nenhuma");
  });

  it("only the if that CONTAINS the exempt creation — an if next to, in the same as, not", () => {
    expect(pairsOfPolicy(SINTETICO).find((p) => p.nome === "pol_fora_do_if on t")?.guarda).toBe("nenhuma");
  });

  it("foreach loop … format('… %s … public.%I') is expanded by table", () => {
    const achados = namesProibidos(pairsOfPolicy(SINTETICO));
    expect(achados).toContain("tenant_isolation_tab_a_all on tab_a");
    expect(achados).not.toContain("tenant_isolation_tab_b_all on tab_b");
  });

  it("intermediate redefinition: accuses the one that differs from the final one and spares the identical one", () => {
    expect(redefinicoesIntermediarias(SINTETICO)).toEqual([expect.stringMatching(/^sel_larga on t: /)]);
  });

  it("trigger: matches name AND table, saves the drop+create pair and classifies the guard", () => {
    const achados = namesProibidos(pairsOfTrigger(SINTETICO));
    expect(achados).toContain("trg_velho on t");
    expect(achados).not.toContain("trg_par on t");
    expect(achados).toContain("trg_mesmo on t");
    expect(achados).not.toContain("trg_mesmo on outra");
    expect(pairsOfTrigger(SINTETICO).find((p) => p.nome === "trg_guardado on t")?.guarda).toBe(
      "existencia",
    );
  });

  it("transitional grant: match the spellings, save the re-grant and see the RE-grant window", () => {
    const achados = concessoesTransitorias(SINTETICO);
    expect(achados.map((c) => c.chave)).toEqual([
      "t2 :: anon",
      "t5 :: anon",
      "t6 :: anon",
      "t7 :: anon",
    ]);
    expect(achados.every((c) => c.maiorJanela.distancia > 0)).toBe(true);
    const t7 = achados.find((c) => c.chave === "t7 :: anon")!;
    const firstLocal = SINTETICO.indexOf("grant all on table public.t7 to anon;");
    const second = SINTETICO.indexOf("grant all on table public.t7 to anon;", firstLocal + 1);
    const row = (post: number) => SINTETICO.slice(0, post).split("\n").length;
    expect(t7.linhaDoGrant).toBe(row(firstLocal));
    expect(t7.maiorJanela.grant).toBe(row(second));
  });
});

describe("baseline.sql does not rebuild what it tears down or replaces", () => {
  it("the instrument is alive in the real file: it finds pairs, loops and redefinitions", () => {
    expect(pairsOfIndex(SQL).length, "nenhum par cria→derruba encontrado — o parser mudou?").toBeGreaterThan(0);
    const inLoop = policiesInLoop(SQL, "create").length + policiesInLoopOfCatalog(SQL, "create").length;
    expect(inLoop, "nenhum laço de policy encontrado, nas DUAS formas — o parser mudou?").toBeGreaterThan(0);
    expect(
      creationsOfPolicy(SQL).map((c) => c.chave),
      "a expansão do laço não chega ao localizador de pares",
    ).toContain("tenant_isolation_<r>_all on <catálogo:r>");
    expect(
      creationsOfTrigger(SQL).length,
      "nenhum trigger literal encontrado — o parser mudou?",
    ).toBeGreaterThan(0);
    expect(
      SQL,
      "nenhuma concessão a anon/public no arquivo — o parser de concessões ficou cego?",
    ).toMatch(/grant[^;]*\bto\b[^;]*\banon\b/i);
  });

  it("no index creation before drop itself, outside of truth condition", () => {
    expect(
      proibidos(pairsOfIndex(SQL)),
      "Índice construído e jogado fora a cada install/update. Tire a criação (ou a torne " +
        "condicional ao mesmo predicado do drop, invertido).\n",
    ).toEqual([]);
  });

  it("no constraint that builds index is created before the drop itself", () => {
    expect(
      proibidos(pairsOfConstraint(SQL)),
      "Constraint UNIQUE/PK/EXCLUDE construída e derrubada a cada install/update — e num clone " +
        "com dados do modelo novo ela falha por duplicata. Tire a criação.\n",
    ).toEqual([]);
  });

  it("no policy is created before the drop itself", () => {
    expect(
      proibidos(pairsOfPolicy(SQL)),
      "Policy recriada e derrubada a cada install/update: entre as duas, a regra antiga volta a " +
        "valer somada às novas. Tire a criação.\n",
    ).toEqual([]);
  });

  it("no trigger is created before the drop itself", () => {
    expect(
      proibidos(pairsOfTrigger(SQL)),
      "Trigger criado e derrubado adiante a cada install/update: entre os dois pontos, o gatilho " +
        "antigo volta a valer. Tire a criação (ou a torne condicional ao mesmo predicado do drop, " +
        "invertido).\n",
    ).toEqual([]);
  });

  it("transitional concessions: only those declared, and none declared age", () => {
    const keys = concessoesTransitorias(SQL).map((c) => c.chave);
    expect(
      [...keys].sort(),
      "Concessão reaplicada a cada install/update só para ser revogada adiante — conserte ou declare " +
        "com o motivo escrito em CONCESSOES_ACEITAS.\n",
    ).toEqual([...CONCESSOES_ACCEPTED.keys()].sort());
    expect(
      [...CONCESSOES_ACCEPTED.keys()].filter((k) => !keys.includes(k)),
      "a concessão declarada sumiu do arquivo: remova de CONCESSOES_ACEITAS",
    ).toEqual([]);
    const largas = concessoesTransitorias(SQL)
      .filter((c) => c.maiorJanela.distancia > 20)
      .map(
        (c) =>
          `${c.chave}: grant ${c.maiorJanela.grant} → revogação ${c.maiorJanela.revoke} (${c.maiorJanela.distancia} linhas)`,
      );
    expect(
      largas,
      "concessão aceita só vale com a revogação ao lado do grant (issues #2251, #2255, #2258)\n",
    ).toEqual([]);
  });

  it("the line found by binary search is the same as slice + split, in every grant and revoke of the file", () => {

    const slowly = (post: number) => SQL.slice(0, post).split("\n").length;
    const positions = [...SQL.matchAll(/\b(grant|revoke)\b/gi)].map((m) => m.index!);
    expect(positions.length).toBeGreaterThan(100);
    const sample = positions.filter((_, i) => i % Math.ceil(positions.length / 60) === 0);
    for (const post of [0, ...sample, SQL.length]) expect(rowOf(SQL, post), `posição ${post}`).toBe(slowly(post));
  });

  it("no policy is reinstalled in an intermediate version different from the final one", () => {
    expect(
      redefinicoesIntermediarias(SQL),
      "Definição intermediária roda a cada update e vale até a final chegar. Tire a intermediária " +
        "(o drop da final já cuida do clone antigo).\n",
    ).toEqual([]);
  });

  it("the conditional creation of ai_models_provider_model_unique depends on the ABSENCE of the constraint", () => {
    const pair = pairsOfIndex(SQL).find((p) => p.nome === "ai_models_provider_model_unique");
    expect(pair, "a criação da 0127 sumiu — confira se a unicidade ainda tem fallback").toBeDefined();
    expect(pair!.guarda).toBe("condicao");
    const rows = SQL.split("\n");
    const window = rows.slice(Math.max(0, pair!.linhaDaCriacao - 8), pair!.linhaDaCriacao).join("\n");
    expect(window).toMatch(/if not exists \(\s*select 1 from pg_constraint\s+where conname = 'ai_models_unique'/);
  });
});
