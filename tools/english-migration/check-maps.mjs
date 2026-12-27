#!/usr/bin/env node
/**
 * G1 map reconciliation.
 *
 *   node tools/english-migration/check-maps.mjs [git-ref]
 *
 * Loads every map under docs/english-migration/maps/ and reports:
 *   - the same old name mapped to different new names (across tickets)
 *   - two different old names mapped to the same new name inside one file/table
 *   - entries whose old name no longer exists at the given ref (default: base)
 *   - new names that are still Portuguese (vocabulary from scan.mjs)
 *   - terms in terms.json that conflict
 *
 * The ref defaults to 79e88b875, the last commit before the rename maps are
 * applied. Pass another ref (for example HEAD) after a W3 ticket.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const MAPS = join(ROOT, "docs/english-migration/maps");
const REF = process.argv[2] ?? "HEAD";

const strip = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s) => strip(s).split(/[^a-z]+/).filter((w) => w.length >= 3);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (s) => new RegExp(`(?<![A-Za-z0-9_])${esc(s)}(?![A-Za-z0-9_])`);

// ---------------------------------------------------------------------------
// Vocabulary (same sources and allowlist as scan.mjs)
// ---------------------------------------------------------------------------
const ALLOW = new Set(["cpf", "cnpj", "lgpd", "pix", "cep", "asaas", "brasilapi", "noweb", "waha", "nuvemshop", "jev", "deskcomm", "real", "reais", "brl"]);
const EXTRA = `montar buscar gerar salvar listar criar atualizar remover obter validar enviar receber carregar
 resolver calcular conferir checar aplicar registrar gravar ler escrever apagar excluir mostrar exibir
 formatar normalizar converter extrair tratar processar consumir disparar agendar cancelar confirmar
 dados conta contas usuario usuarios organizacao organizacoes contato contatos negocio negocios etapa
 etapas funil funis roteador roteadores cobranca cobrancas pagamento pagamentos fatura faturas plano
 planos assinatura assinaturas mensagem mensagens conversa conversas atendimento atendente atendentes
 demanda demandas caso casos agenda agendamento agendamentos tarefa tarefas lembrete lembretes campanha
 campanhas cadencia cadencias modelo modelos variavel variaveis relatorio relatorios metrica metricas
 meta metas canal canais conexao conexoes sessao sessoes chave chaves segredo token tokens valor valores
 campo campos texto textos nome nomes telefone telefones endereco email emails marca marcas tema
 configuracao configuracoes permissao permissoes papel papeis equipe equipes membro membros convite
 convites senha senhas fator fatores sucesso falha falhas erro erros aviso avisos alerta alertas
 janela janelas prazo prazos data datas hora horas dia dias semana semanas mes meses ano anos fuso fusos
 inicio fim antes depois agora hoje ontem amanha atual atuais novo nova novos novas antigo antiga velho
 primeiro primeira ultimo ultima proximo proxima anterior total totais soma media maximo minimo limite
 limites teto piso quantidade contagem lista listas item itens linha linhas coluna colunas tabela tabelas
 banco consulta consultas filtro filtros ordem pagina paginas tela telas botao botoes cartao cartoes
 painel paineis aba abas menu rota rotas pasta pastas arquivo arquivos imagem imagens audio video midia
 midias anexo anexos documento documentos voz ligacao ligacoes chamada chamadas grupo grupos cliente
 clientes lead leads produto produtos pedido pedidos proposta propostas comercial venda vendas
 compra compras preco precos desconto descontos estoque loja lojas entrega entregas frete endereco
 ouvidoria relato relatos ocorrencia ocorrencias revisao revisoes aprovacao aprovado aprovada rascunho
 publicado publicada versao versoes agente agentes ferramenta ferramentas memoria memorias conhecimento
 base fonte fontes resposta respostas pergunta perguntas instrucao instrucoes regra regras gatilho
 gatilhos acao acoes evento eventos fila filas trabalho trabalhador relogio tempo vez vezes passo passos
 estado estados situacao pendente pendentes aberta aberto fechada fechado ativo ativa ativos inativo
 ligado ligada desligado desligada habilitado vazio vazia cheio pronto pronta feito feita falta
 sem com para por pelo pela pelos pelas uma uns umas dos das nos nas num numa entre sobre ate desde
 quando onde como porque qual quais quem cada todo toda todos todas nenhum nenhuma algum alguma mesmo
 tambem ainda apenas somente sempre nunca deve pode precisa tem esta estao sao foi ser estar ter fazer
 eh tem nao sim seu sua seus suas meu minha nosso nossa dele dela isso isto aquilo outro outra outros`.split(/\s+/).filter(Boolean);

function buildVocab() {
  const pt = new Set();
  const en = new Set();
  const add = (obj) => {
    for (const [k, v] of Object.entries(obj)) {
      words(k).forEach((w) => pt.add(w));
      if (typeof v === "string") words(v).forEach((w) => en.add(w));
    }
  };
  add(JSON.parse(readFileSync(join(ROOT, "lib/i18n/translations/en.json"), "utf8")));
  try {
    add(JSON.parse(readFileSync(join(HERE, "glossary/f3-catalogo.json"), "utf8")));
  } catch {}
  const voc = new Set([...pt].filter((w) => !en.has(w)));
  for (const w of EXTRA) if (w.length >= 3) voc.add(strip(w));
  for (const w of "lead leads email emails token tokens video audio menu total item base real meta plano data media status agenda resolver central grade final normal global brasil civil diff euro param temporal sao paulo converter site sites".split(" ")) voc.delete(w);
  for (const w of ALLOW) voc.delete(w);
  return voc;
}

const VOC = buildVocab();
const splitIdent = (s) =>
  s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[^A-Za-z]+/).map(strip).filter((w) => w.length >= 3);
const ptWords = (s) => splitIdent(s).filter((w) => VOC.has(w));

// ---------------------------------------------------------------------------
// Ref access
// ---------------------------------------------------------------------------
const git = (args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
const refFiles = new Set(git(["ls-tree", "-r", "--name-only", REF]).split("\n").filter(Boolean));
const refDirs = new Set();
for (const f of refFiles) {
  const parts = f.split("/");
  for (let i = 1; i < parts.length; i++) refDirs.add(parts.slice(0, i).join("/"));
}
const contentCache = new Map();
function refContent(path) {
  if (!contentCache.has(path)) contentCache.set(path, git(["show", `${REF}:${path}`]));
  return contentCache.get(path);
}

// Virtual tree after the path/route moves seen so far. Used only to answer
// "does this old path exist when this entry runs?", not to rewrite files.
const produced = new Set();
const prefixMoves = [];
function virtualExists(path, depth = 0) {
  if (refFiles.has(path) || refDirs.has(path) || produced.has(path)) return true;
  if (depth > 12) return false;
  for (let i = prefixMoves.length - 1; i >= 0; i--) {
    const { from, to } = prefixMoves[i];
    if (path === to) return virtualExists(from, depth + 1);
    if (path.startsWith(`${to}/`)) return virtualExists(`${from}${path.slice(to.length)}`, depth + 1);
  }
  return false;
}
function resolveRefPath(path, depth = 0) {
  if (refFiles.has(path)) return path;
  if (depth > 12) return null;
  for (let i = prefixMoves.length - 1; i >= 0; i--) {
    const { from, to } = prefixMoves[i];
    if (path === to) return resolveRefPath(from, depth + 1);
    if (path.startsWith(`${to}/`)) return resolveRefPath(`${from}${path.slice(to.length)}`, depth + 1);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Report helpers
// ---------------------------------------------------------------------------
const problems = [];
const summary = {};
function problem(category, message) {
  problems.push({ category, message });
}
function add(map, key, oldName, newName, where) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push({ oldName, newName, where });
}
function conflictsByOld(entries, label) {
  const seen = new Map();
  for (const e of entries) {
    const key = `${e.scope}\0${e.old}`;
    if (seen.has(key) && seen.get(key) !== e.new) {
      problem("old-mapped-twice", `${label}: "${e.old}" -> "${seen.get(key)}" and "${e.new}" (${e.scope})`);
    }
    seen.set(key, e.new);
  }
}
function collisionsByNew(entries, label, scopeOf) {
  const seen = new Map();
  for (const e of entries) {
    const key = `${scopeOf(e)}\0${e.new}`;
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(e.old);
  }
  for (const [key, olds] of seen) {
    if (olds.length > 1) problem("new-collision", `${label}: ${olds.map((o) => `"${o}"`).join(", ")} all map to "${key.split("\0")[1]}" (${key.split("\0")[0]})`);
  }
}

// ---------------------------------------------------------------------------
// Load maps
// ---------------------------------------------------------------------------
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const pathMoves = [];
const routeEntries = [];
const contractEntries = [];
const identifierEntries = [];
const dbMaps = [];
let terms = {};

for (const file of walk(MAPS).filter((f) => f.endsWith(".json"))) {
  const rel = relative(MAPS, file).replaceAll("\\", "/");
  const json = JSON.parse(readFileSync(file, "utf8"));
  if (rel === "03-paths.json") {
    for (const m of json.moves ?? []) pathMoves.push({ ...m, map: rel });
  } else if (rel === "06-routes.json") {
    for (const r of json.routes ?? []) routeEntries.push({ ...r, kind: "route", map: rel });
    // `external` is the list of public URLs that must NOT be renamed, not a
    // rename map. Keep it out of the conflict checks.
    summary.externalUrls = { entries: (json.external ?? []).length };
  } else if (rel === "07-contracts.json") {
    for (const [section, entries] of Object.entries(json)) {
      if (!Array.isArray(entries)) continue;
      for (const e of entries) contractEntries.push({ ...e, section, map: rel });
    }
  } else if (rel.startsWith("04-identifiers/")) {
    for (const s of json.symbols ?? []) identifierEntries.push({ ...s, map: rel });
  } else if (rel.startsWith("05-db/")) {
    dbMaps.push({ file: rel, data: json });
  } else if (rel === "terms.json") {
    terms = json;
  }
}

// ---------------------------------------------------------------------------
// 1. Same old -> different new
// ---------------------------------------------------------------------------
conflictsByOld(pathMoves.map((m) => ({ scope: "path", old: m.from, new: m.to })), "paths");
conflictsByOld(routeEntries.map((r) => ({ scope: r.kind, old: r.from, new: r.to })), "routes");
conflictsByOld(
  identifierEntries.map((s) => ({ scope: s.file, old: s.old, new: s.new })),
  "identifiers",
);
for (const section of new Set(contractEntries.map((e) => e.section))) {
  conflictsByOld(
    contractEntries.filter((e) => e.section === section).map((e) => ({ scope: section, old: e.old, new: e.new })),
    `contracts/${section}`,
  );
}
for (const { file, data } of dbMaps) {
  for (const [section, value] of Object.entries(data)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const entries = [];
    for (const [oldName, newValue] of Object.entries(value)) {
      if (typeof newValue === "string") entries.push({ scope: section, old: oldName, new: newValue });
    }
    conflictsByOld(entries, `db/${file}/${section}`);
  }
}

// ---------------------------------------------------------------------------
// 2. Different old -> same new
// ---------------------------------------------------------------------------
collisionsByNew(pathMoves.map((m) => ({ scope: "path", old: m.from, new: m.to })), "paths", (e) => e.scope);
collisionsByNew(routeEntries.map((r) => ({ scope: r.kind, old: r.from, new: r.to })), "routes", (e) => e.scope);
collisionsByNew(
  identifierEntries.map((s) => ({ scope: s.file, old: s.old, new: s.new })),
  "identifiers",
  (e) => e.scope,
);
for (const section of new Set(contractEntries.map((e) => e.section))) {
  collisionsByNew(
    contractEntries.filter((e) => e.section === section).map((e) => ({ scope: section, old: e.old, new: e.new })),
    `contracts/${section}`,
    (e) => e.scope,
  );
}

// DB tables and columns need the new table/column names to compare scopes.
const dbTables = new Map();
const dbColumns = new Map();
for (const { data } of dbMaps) {
  for (const [oldName, newName] of Object.entries(data.tables ?? {})) dbTables.set(oldName, newName);
  for (const [key, newName] of Object.entries(data.columns ?? {})) dbColumns.set(key, newName);
}
const newTable = (t) => dbTables.get(t) ?? t;
const newColumn = (t, c) => dbColumns.get(`${t}.${c}`) ?? c;

for (const { file, data } of dbMaps) {
  for (const [section, value] of Object.entries(data)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    if (section === "columns") {
      collisionsByNew(
        Object.entries(value).map(([key, newName]) => {
          const dot = key.indexOf(".");
          const table = dot === -1 ? key : key.slice(0, dot);
          return { scope: newTable(table), old: key, new: newName };
        }),
        `db/${file}/columns`,
        (e) => e.scope,
      );
    } else if (section === "values" || section === "jsonKeys") {
      for (const [key, nested] of Object.entries(value)) {
        if (!nested || typeof nested !== "object") continue;
        const dot = key.indexOf(".");
        const table = dot === -1 ? key : key.slice(0, dot);
        const column = dot === -1 ? "" : key.slice(dot + 1);
        const scope = `${newTable(table)}.${newColumn(table, column)}`;
        collisionsByNew(
          Object.entries(nested).map(([oldName, newName]) => ({ scope, old: `${key}.${oldName}`, new: newName })),
          `db/${file}/${section}`,
          (e) => e.scope,
        );
      }
    } else if (section !== "tables") {
      collisionsByNew(
        Object.entries(value).map(([oldName, newName]) => ({ scope: section, old: oldName, new: newName })),
        `db/${file}/${section}`,
        (e) => e.scope,
      );
    }
  }
}
collisionsByNew(
  Object.entries(dbTables).map(([oldName, newName]) => ({ scope: "tables", old: oldName, new: newName })),
  "db/tables",
  (e) => e.scope,
);

// ---------------------------------------------------------------------------
// 3. Old name no longer exists
// ---------------------------------------------------------------------------
let missingPath = 0;
for (const m of pathMoves) {
  if (!virtualExists(m.from)) {
    missingPath++;
    if (missingPath <= 100) problem("missing-old", `paths: "${m.from}" does not exist at ${REF} or after an earlier move`);
  }
  produced.add(m.to);
  if (!refFiles.has(m.from)) prefixMoves.push({ from: m.from, to: m.to });
}
summary.paths = { moves: pathMoves.length, missingFrom: missingPath };

let missingRoute = 0;
for (const r of routeEntries) {
  if (!virtualExists(r.from)) {
    missingRoute++;
    if (missingRoute <= 15) problem("missing-old", `routes: "${r.from}" does not exist at ${REF} or after an earlier move`);
  }
  produced.add(r.to);
}
summary.routes = { entries: routeEntries.length, missingFrom: missingRoute };

let missingIdentifier = 0;
for (const s of identifierEntries) {
  const refPath = resolveRefPath(s.file);
  if (!refPath || !refContent(refPath).match(wordRe(s.old))) {
    missingIdentifier++;
    if (missingIdentifier <= 15) problem("missing-old", `identifiers: "${s.old}" not found in ${s.file} at ${REF}`);
  }
}
summary.identifiers = { entries: identifierEntries.length, missingOld: missingIdentifier };

let missingContract = 0;
for (const e of contractEntries) {
  for (const where of e.where ?? []) {
    const refPath = resolveRefPath(where);
    if (!refPath || !refContent(refPath).includes(e.old)) {
      missingContract++;
      if (missingContract <= 100) problem("missing-old", `contracts/${e.section}: "${e.old}" not found in ${where} at ${REF}`);
    }
  }
}
summary.contracts = { entries: contractEntries.length, missingOld: missingContract };

const baseline = refContent("supabase/baseline.sql");
let missingDb = 0;
let dbAppOnlyValues = 0;
for (const { file, data } of dbMaps) {
  for (const [section, value] of Object.entries(data)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    if (section === "values" || section === "jsonKeys" || section === "realtime") {
      // These may live only in application code or JSONB payloads; the
      // baseline check is informational, matching check-db-map.mjs.
      for (const nested of Object.values(value)) {
        if (!nested || typeof nested !== "object") continue;
        for (const oldName of Object.keys(nested)) {
          if (!baseline.includes(`'${oldName}'`) && !baseline.match(wordRe(oldName))) dbAppOnlyValues++;
        }
      }
      continue;
    }
    for (const oldName of Object.keys(value)) {
      const candidate =
        section === "columns" && oldName.includes(".") ? oldName.slice(oldName.indexOf(".") + 1) : oldName;
      const needle =
        section === "functions"
          ? new RegExp(`function\\s+(?:"?public"?\\.)?"?${esc(oldName)}"?\\s*\\(`)
          : section === "triggers"
            ? new RegExp(`trigger\\s+"?${esc(oldName)}"?\\b`)
            : section === "constraints"
              ? new RegExp(`constraint\\s+"?${esc(oldName)}"?\\b`)
              : section === "indexes"
                ? new RegExp(`index\\s+(?:if not exists\\s+)?"?${esc(oldName)}"?\\b`)
                : section === "policies"
                  ? new RegExp(`policy\\s+"?${esc(oldName)}"?\\b`)
                  : section === "buckets" || section === "realtime"
                    ? new RegExp(`'${esc(oldName)}'`)
                    : wordRe(candidate);
      if (!needle.test(baseline)) {
        missingDb++;
        if (missingDb <= 100) problem("missing-old", `db/${file}/${section}: "${oldName}" not found in baseline at ${REF}`);
      }
    }
  }
}
summary.db = { maps: dbMaps.length, missingOld: missingDb, appOnlyValues: dbAppOnlyValues };

// ---------------------------------------------------------------------------
// 4. New name still Portuguese
// ---------------------------------------------------------------------------
function checkPortuguese(label, value, scope) {
  if (typeof value !== "string") return;
  const hits = label.startsWith("path") || label.startsWith("route")
    ? value
        .split("/")
        // Bracketed segments are Next.js route params; the folder name is the
        // param name and part of the route contract, so it is not a rename.
        .filter((seg) => !seg.startsWith("[") && !seg.endsWith("]"))
        .flatMap((seg) => ptWords(seg.replace(/\.[a-z0-9]+$/i, "")))
    : ptWords(value);
  if (hits.length) problem("portuguese-new", `${label}: "${value}" still has Portuguese (${hits.join(", ")})${scope ? ` [${scope}]` : ""}`);
}

// The maps are sequential: a file move may land in a folder that a later
// folder move renames. Check the final path, not the intermediate one.
const finalPath = new Array(pathMoves.length);
{
  const tracked = [];
  for (let i = 0; i < pathMoves.length; i++) {
    const move = pathMoves[i];
    tracked.push({ i, path: move.to });
    for (const t of tracked) {
      if (t.path === move.from) t.path = move.to;
      else if (t.path.startsWith(`${move.from}/`)) t.path = `${move.to}${t.path.slice(move.from.length)}`;
    }
  }
  // Route moves rename app/ folders (and therefore URLs) after the path map.
  // They are independent, so apply the deepest `from` first (W3-06 rule).
  const routesDeepestFirst = [...routeEntries].sort((a, b) => b.from.length - a.from.length);
  for (const route of routesDeepestFirst) {
    for (const t of tracked) {
      if (t.path === route.from) t.path = route.to;
      else if (t.path.startsWith(`${route.from}/`)) t.path = `${route.to}${t.path.slice(route.from.length)}`;
    }
  }
  for (const t of tracked) finalPath[t.i] = t.path;
}

let ptPath = 0;
for (let i = 0; i < pathMoves.length; i++) {
  const before = problems.length;
  checkPortuguese("paths", finalPath[i] ?? pathMoves[i].to);
  if (problems.length > before) ptPath++;
}
let ptRoute = 0;
for (const r of routeEntries) {
  const before = problems.length;
  checkPortuguese("routes", r.to);
  if (problems.length > before) ptRoute++;
}
let ptIdentifier = 0;
for (const s of identifierEntries) {
  const before = problems.length;
  checkPortuguese("identifiers", s.new, `${s.file}: ${s.old}`);
  if (problems.length > before) ptIdentifier++;
}
let ptContract = 0;
for (const e of contractEntries) {
  const before = problems.length;
  checkPortuguese(`contracts/${e.section}`, e.new, e.old);
  if (problems.length > before) ptContract++;
}
let ptDb = 0;
for (const { file, data } of dbMaps) {
  for (const [section, value] of Object.entries(data)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    for (const [oldName, newValue] of Object.entries(value)) {
      if (typeof newValue === "string") {
        const before = problems.length;
        checkPortuguese(`db/${file}/${section}`, newValue, oldName);
        if (problems.length > before) ptDb++;
      } else if (newValue && typeof newValue === "object") {
        for (const [oldKey, newName] of Object.entries(newValue)) {
          const before = problems.length;
          checkPortuguese(`db/${file}/${section}`, newName, `${oldName}.${oldKey}`);
          if (problems.length > before) ptDb++;
        }
      }
    }
  }
}
summary.portugueseNew = { paths: ptPath, routes: ptRoute, identifiers: ptIdentifier, contracts: ptContract, db: ptDb };

// ---------------------------------------------------------------------------
// 5. terms.json conflicts
// ---------------------------------------------------------------------------
const glossary = JSON.parse(readFileSync(join(ROOT, "lib/i18n/translations/en.json"), "utf8"));
const normalizeTerm = (s) => s.trim().toLowerCase();
const termsByEnglish = new Map();
let ptTerm = 0;
let termConflicts = 0;
for (const [pt, en] of Object.entries(terms)) {
  if (typeof en !== "string") {
    problem("terms", `terms.json: "${pt}" has a non-string value`);
    continue;
  }
  if (ptWords(en).length) {
    ptTerm++;
    problem("terms", `terms.json: "${pt}" -> "${en}" still has Portuguese`);
  }
  const reference = glossary[pt];
  if (typeof reference === "string" && normalizeTerm(reference) !== normalizeTerm(en)) {
    termConflicts++;
    problem("terms", `terms.json: "${pt}" -> "${en}" conflicts with the UI glossary -> "${reference}"`);
  }
  if (!termsByEnglish.has(en)) termsByEnglish.set(en, []);
  termsByEnglish.get(en).push(pt);
}
summary.terms = {
  entries: Object.keys(terms).length,
  portugueseValues: ptTerm,
  conflictsWithUiGlossary: termConflicts,
  // Synonyms are legitimate; report the count, not a failure.
  englishValuesWithSeveralTerms: [...termsByEnglish.values()].filter((v) => v.length > 1).length,
};

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------
const byCategory = new Map();
for (const p of problems) {
  if (!byCategory.has(p.category)) byCategory.set(p.category, []);
  byCategory.get(p.category).push(p.message);
}
console.log(`check-maps: ref ${REF}`);
console.log(JSON.stringify(summary, null, 2));
console.log(`problems: ${problems.length}`);
for (const [category, messages] of byCategory) {
  console.log(`\n${category}: ${messages.length}`);
  for (const message of messages.slice(0, 200)) console.log(`  - ${message}`);
  if (messages.length > 200) console.log(`  ... ${messages.length - 200} more`);
}
process.exit(problems.length ? 1 : 0);
