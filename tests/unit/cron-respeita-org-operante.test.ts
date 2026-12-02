import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIR_CRON = join(ROOT, "app", "api", "v1", "cron");
const MODULE_OF_RULE = "@/lib/organizacao/operante";
const FUNCTION_SQL_OF_RULE = "fn_org_operante(";

const SYMBOLS_OF_FILTER = new Set(["idsDeOrgsParadas", "ehOperante"]);
const DEPTH_MAXIMUM = 4;

const NOT_AND_FILTER = new Set([join(ROOT, "app", "api", "v1", "messages", "_handler.ts")]);

const WITHOUT_FILTER: Record<string, string> = {
  "agenda-google-push": "sincronia com o Google Agenda: deliberadamente não gatilhada (spec §4)",
  "agenda-google-refresh": "renova token do Google Agenda: deliberadamente não gatilhado (spec §4)",
  "agenda-google-sync": "sincronia com o Google Agenda: deliberadamente não gatilhada (spec §4)",
  "agent-dispatcher": "no-op permanente desde a convergência; não há o que filtrar",
  "canal-mudo-watcher": "só abre aviso na Central da própria org; sem custo nem saída",
  "case-stale-watcher": "só reabre aviso de caso na Central; sem custo nem saída",
  "channel-health": "só pergunta ao transporte se a sessão está de pé; nenhuma mensagem ao cliente",
  "contact-avatars": "baixa a foto de perfil: deliberadamente não gatilhado (spec §4)",
  "contact-birthdays": "só emite contact.birthday; o consumidor (automationRulesHandler) é 'pula'",
  "contact-phones": "só consulta o transporte para achar o telefone; nenhuma mensagem ao cliente",
  "contact-proposals-watcher": "só expira propostas de dado vencidas; escrita interna",
  "data-retention": "retenção e expurgo: obrigação, nunca bloqueada (spec §1.3)",
  "followup-sem-agente": "só abre aviso na Central sobre fluxo sem agente; sem custo nem saída",
  "handoff-devolucao": "devolve a conversa à IA; a IA só fala por evento, barrado pelo gate e pelo dispatcher",
  "rodizio-devolucao": "devolve a conversa à fila e ao rodízio; não manda mensagem nenhuma, sem custo de modelo ou de canal",
  "lead-date-field-due": "só emite lead.date_field_due; o consumidor (automationRulesHandler) é 'pula'",
  "lead-time-triggers": "só emite lead.silent_for/stage_stale; o consumidor (automationRulesHandler) é 'pula'",
  "lgpd-sla-watcher": "LGPD nunca é bloqueada (spec §1.3)",
  "media-retention": "retenção de mídia: apagar é obrigação, não custo",
  "mcp-oauth-revogacao": "revoga acesso de terceiro do contato (encerramento/LGPD): obrigação, nunca bloqueada",
  "proposal-acceptance-rate": "só calcula a taxa e abre aviso interno; sem custo nem saída",
  "proposal-expiry": "só vence proposta e abre aviso interno; sem custo nem saída",
  "proposal-promised-not-created": "só abre aviso interno de promessa vencida; sem custo nem saída",
  "proposta-travada": "só destrava proposta presa em 'enviando'; escrita interna",
  "recover-stuck-calls": "só encerra ligação presa em toque; corrige estado, nada sai nem custa",
  "recover-stuck-messages": "marca failed e avisa, nunca reenvia: deliberadamente não gatilhado (spec §4)",
  "recurring-entries": "só gera lançamento financeiro pendente; escrita interna",
  "risk-watcher": "só classifica risco e registra a proposta de reativação; nada sai",
  "routing-worker": "só distribui o dono da conversa; sem custo nem saída",
  "snooze-watcher": "só reabre conversa adiada; sem custo nem saída",
  "storage-redaction": "LGPD e retenção nunca são bloqueadas (spec §1.3)",
  "sync-model-catalog": "catálogo da instalação inteira; não pertence a organização nenhuma",
  "webhook-log-retention": "retenção do arquivo de webhook: obrigação, nunca bloqueada",
  "webhook-replay": "reprocessa ENTRADA dos canais pela mesma ingestão da rota; mensagem que chega continua gravada (spec §1.3)",
};

function routesOfCron(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(DIR_CRON, e.name, "route.ts")))
    .map((e) => e.name)
    .sort();
}


function onlyOfType(inValue: ts.ImportDeclaration): boolean {
  const clause = inValue.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const nomeados = clause.namedBindings;
  return (
    !clause.name &&
    nomeados !== undefined &&
    ts.isNamedImports(nomeados) &&
    nomeados.elements.length > 0 &&
    nomeados.elements.every((el) => el.isTypeOnly)
  );
}


function usesRuleInSource(source: string, name: string): boolean {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
  const namesLocais = new Set<string>();
  for (const st of file.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (st.moduleSpecifier.text !== MODULE_OF_RULE || onlyOfType(st)) continue;
    const nomeados = st.importClause?.namedBindings;
    if (!nomeados || !ts.isNamedImports(nomeados)) continue;
    for (const el of nomeados.elements) {
      if (!el.isTypeOnly && SYMBOLS_OF_FILTER.has((el.propertyName ?? el.name).text)) namesLocais.add(el.name.text);
    }
  }
  let uses = false;
  const visitar = (inValue: ts.Node): void => {
    if (uses || ts.isImportDeclaration(inValue)) return;
    if (ts.isIdentifier(inValue) && namesLocais.has(inValue.text)) {
      uses = true;
      return;
    }
    if (
      (ts.isStringLiteral(inValue) ||
        ts.isNoSubstitutionTemplateLiteral(inValue) ||
        ts.isTemplateHead(inValue) ||
        ts.isTemplateMiddle(inValue) ||
        ts.isTemplateTail(inValue)) &&
      inValue.text.includes(FUNCTION_SQL_OF_RULE)
    ) {
      uses = true;
      return;
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(file);
  return uses;
}

function resolveInDisk(especificador: string): string | null {
  const base = join(ROOT, especificador.slice(2));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

type Read = (path: string) => string;
type Resolve = (especificador: string) => string | null;

function importsOf(path: string, read: Read, resolve: Resolve): string[] {
  const file = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  const output: string[] = [];
  for (const st of file.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    if (onlyOfType(st) || !st.moduleSpecifier.text.startsWith("@/")) continue;
    const target = resolve(st.moduleSpecifier.text);
    if (target && !NOT_AND_FILTER.has(target)) output.push(target);
  }
  return output;
}

function pathUntilFilter(entry: string, read: Read, resolve: Resolve): string[] | null {
  const visitados = new Set([entry]);
  let boundary = [{ atual: entry, cadeia: [entry] }];
  for (let level = 0; level <= DEPTH_MAXIMUM && boundary.length > 0; level++) {
    const next: typeof boundary = [];
    for (const { atual: current, cadeia: chain } of boundary) {
      if (usesRuleInSource(read(current), current)) return chain;
      for (const target of importsOf(current, read, resolve)) {
        if (visitados.has(target)) continue;
        visitados.add(target);
        next.push({ atual: target, cadeia: [...chain, target] });
      }
    }
    boundary = next;
  }
  return null;
}

const readDisk: Read = (path) => readFileSync(path, "utf8");

function routeRespect(route: string): boolean {
  return pathUntilFilter(join(DIR_CRON, route, "route.ts"), readDisk, resolveInDisk) !== null;
}

describe("a sonda", () => {
  it("recognizes ruler call and SQL function (positive controls)", () => {
    expect(usesRuleInSource(`import { idsDeOrgsParadas } from "@/lib/organizacao/operante";\nawait idsDeOrgsParadas(admin);`, "a.ts")).toBe(true);
    expect(
      usesRuleInSource("await pool.query(`select public.fn_org_operante($1) as operante`, [id]);", "b.ts"),
    ).toBe(true);
  });

  it("the output port exists and is the one that does not count as a filter (NAO_E_FILTRO control)", () => {
    for (const path of NOT_AND_FILTER) expect(existsSync(path), path).toBe(true);
  });

  it("importing the ruler is not enough: just USING a filter symbol counts (negative controls)", () => {

    expect(
      usesRuleInSource(
        `import { OrgNaoOperanteError } from "@/lib/organizacao/operante";\nif (e instanceof OrgNaoOperanteError) x();`,
        "e.ts",
      ),
    ).toBe(false);
    expect(
      usesRuleInSource(`import { assertOrgOperante } from "@/lib/organizacao/operante";\nawait assertOrgOperante(db, id);`, "f.ts"),
    ).toBe(false);

    expect(usesRuleInSource(`import { ehOperante } from "@/lib/organizacao/operante";\nexport const x = 1;`, "g.ts")).toBe(false);

    expect(
      usesRuleInSource(`import { type TipoDeSuspensao } from "@/lib/organizacao/operante";\nlet t: TipoDeSuspensao;`, "h.ts"),
    ).toBe(false);
  });

  it("using an account filter symbol, including with alias (positive controls)", () => {
    expect(
      usesRuleInSource(`import { ehOperante as op } from "@/lib/organizacao/operante";\nif (!op(s)) return;`, "i.ts"),
    ).toBe(true);
    expect(
      usesRuleInSource(
        `import { type TipoDeSuspensao, idsDeOrgsParadas } from "@/lib/organizacao/operante";\nawait idsDeOrgsParadas(admin);`,
        "j.ts",
      ),
    ).toBe(true);
  });

  it("follows imports @/ transitively to the module that uses the filter (tree controls)", () => {
    const tree = (sheet: string, importOfRoute = `import { a } from "@/lib/a";`): Record<string, string> => ({
      [join(ROOT, "rota.ts")]: `${importOfRoute}\na();`,
      [join(ROOT, "lib", "a.ts")]: `import { b } from "@/lib/b";\nimport { rota } from "@/rota";\nexport const a = () => b();`,
      [join(ROOT, "lib", "b.ts")]: sheet,
    });
    const respectIn = (files: Record<string, string>) =>
      pathUntilFilter(
        join(ROOT, "rota.ts"),
        (c) => files[c] ?? "",
        (esp) => {
          const target = join(ROOT, `${esp.slice(2)}.ts`);
          return target in files ? target : null;
        },
      );
    const usesTwoLevelsBelow = `import { idsDeOrgsParadas } from "@/lib/organizacao/operante";\nexport const b = () => idsDeOrgsParadas(admin);`;
    expect(respectIn(tree(usesTwoLevelsBelow))).toEqual([
      join(ROOT, "rota.ts"),
      join(ROOT, "lib", "a.ts"),
      join(ROOT, "lib", "b.ts"),
    ]);
    const onlyClassOfError = `import { OrgNaoOperanteError } from "@/lib/organizacao/operante";\nexport const b = () => { throw new OrgNaoOperanteError("o", null); };`;
    expect(respectIn(tree(onlyClassOfError))).toBeNull();

    expect(respectIn(tree(usesTwoLevelsBelow, `import { type a } from "@/lib/a";`))).toBeNull();
  });

  it("You can't make mistakes with comments or imports just by type (negative controls)", () => {
    expect(usesRuleInSource("// não chama fn_org_operante( aqui\nexport const x = 1;", "c.ts")).toBe(false);
    expect(usesRuleInSource(`import type { TipoDeSuspensao } from "@/lib/organizacao/operante";`, "d.ts")).toBe(false);
  });
});

describe("crons × stopped organization", () => {
  const routes = routesOfCron();

  it("crons directory was read (live instrument)", () => {
    expect(routes).toContain("event-log-drain");
    expect(routes).toContain("kb-conversations-batch");
  });



  it("followup-flow-worker reaches the ruler BY silence-sweep → gate, and without the gate filter it turns red", () => {
    const route = join(DIR_CRON, "followup-flow-worker", "route.ts");
    const gate = join(ROOT, "lib", "ai", "elegibilidade", "gate.ts");
    const send = join(ROOT, "lib", "followup", "enviar-texto-fixo.ts");

    const withoutSend: Read = (c) => (c === send ? "" : readDisk(c));
    expect(pathUntilFilter(route, withoutSend, resolveInDisk)).toEqual([
      route,
      join(ROOT, "lib", "followup", "silence-sweep.ts"),
      gate,
    ]);


    expect(readDisk(gate)).toContain("ehOperante(");
    expect(readDisk(send)).toContain("OrgNaoOperanteError");
    const gateWithoutFilter: Read = (c) => (c === gate ? readDisk(c).replaceAll("ehOperante(", "Boolean(") : readDisk(c));
    expect(pathUntilFilter(route, gateWithoutFilter, resolveInDisk)).toBeNull();
  });

  it.each(routes)("%s uses the ruler or appears in SEM_FILTRO for a reason", (route) => {
    expect(
      routeRespect(route) || route in WITHOUT_FILTER,
      `app/api/v1/cron/${route} não filtra organização parada. Chame idsDeOrgsParadas/ehOperante ` +
        `de ${MODULE_OF_RULE} (ou fn_org_operante no SQL) — ou, se ela não custa nem sai para fora, ` +
        "acrescente-a a SEM_FILTRO com o motivo.",
    ).toBe(true);
  });

  it("the list just shrinks: every entry exists and still doesn't use the ruler", () => {
    for (const route of Object.keys(WITHOUT_FILTER)) {
      expect(existsSync(join(DIR_CRON, route, "route.ts")), `${route} não existe mais — tire de SEM_FILTRO`).toBe(true);
      expect(routeRespect(route), `${route} já usa a régua — tire de SEM_FILTRO`).toBe(false);
    }
  });

  it("every reason has at least 20 characters", () => {
    for (const [route, reason] of Object.entries(WITHOUT_FILTER)) {
      expect(reason.trim().length, `${route}: motivo curto demais`).toBeGreaterThanOrEqual(20);
    }
  });

  it("the billing route is not included in the list — it filters by the ruler (PR 3a)", () => {
    expect(Object.keys(WITHOUT_FILTER)).not.toContain("cobranca");
  });
});
