#!/usr/bin/env node
/**
 * Report Portuguese left in the codebase.
 *
 *   node tools/english-migration/scan.mjs summary
 *   node tools/english-migration/scan.mjs paths        # folders/files with Portuguese names  -> out/paths.json
 *   node tools/english-migration/scan.mjs identifiers  # TS declarations with Portuguese names -> out/identifiers.json
 *   node tools/english-migration/scan.mjs comments     # TS comments with Portuguese          -> out/comments.json
 *   node tools/english-migration/scan.mjs text <glob-prefix>  # lines with Portuguese in md/sql/sh -> out/text.json
 *
 * A word is Portuguese when it is in the Portuguese side of the UI glossary (lib/i18n/traducoes/en.json
 * keys + glossary/f3-catalogo.json keys) and never on the English side, plus a short list of common code
 * stems (EXTRA). Accents are stripped, so `configuracao` matches `configuração`. Identifiers are split on
 * camelCase, snake_case and kebab-case. ALLOW lists words kept on purpose (legal ids, proper nouns).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ts } from "ts-morph";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
// under node_modules: guard tests that scan the whole disk skip it (out/ inside the repo broke namespace-das-imagens)
const OUT = join(HERE, "node_modules/.cache/out");
mkdirSync(OUT, { recursive: true });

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

const strip = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s) => strip(s).split(/[^a-z]+/).filter((w) => w.length >= 3);
function buildVocab() {
  const pt = new Set(), en = new Set();
  const add = (obj) => {
    for (const [k, v] of Object.entries(obj)) {
      words(k).forEach((w) => pt.add(w));
      if (typeof v === "string") words(v).forEach((w) => en.add(w));
    }
  };
  add(JSON.parse(readFileSync(join(ROOT, "lib/i18n/translations/en.json"), "utf8")));
  try { add(JSON.parse(readFileSync(join(HERE, "glossary/f3-catalogo.json"), "utf8"))); } catch {}
  const voc = new Set([...pt].filter((w) => !en.has(w)));
  for (const w of EXTRA) if (w.length >= 3) voc.add(strip(w));
  // words that are also normal English/code words: never Portuguese on their own
  for (const w of "lead leads email emails token tokens video audio menu total item base real meta plano data media status agenda resolver central grade final normal global".split(" ")) voc.delete(w);
  for (const w of ALLOW) voc.delete(w);
  return voc;
}
const VOC = buildVocab();
const splitIdent = (s) =>
  s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").split(/[^A-Za-z]+/).map(strip).filter((w) => w.length >= 3);
const ptWords = (list) => list.filter((w) => VOC.has(w));
const isPtIdent = (name) => ptWords(splitIdent(name)).length > 0;
const isPtText = (s) => {
  const ws = words(s);
  if (ws.length < 2) return ws.length === 1 && VOC.has(ws[0]) && /[^\x00-\x7f]/.test(s);
  const n = ptWords(ws).length;
  return n >= 2 && n / ws.length >= 0.3;
};

const SKIP = [/^node_modules\//, /^tools\/english-migration\//, /^docs\/english-migration\//, /^supabase\/(legacy-)?migrations\//, /(^|\/)node_modules\//];
// --prefix <path> (repeatable) limits every mode to those paths: a ticket checks only its own scope.
// --scope <file> reads one path prefix (or exact file) per line, e.g. docs/english-migration/tickets/scope/W1-07.txt
const PREFIXES = process.argv.flatMap((a, i, all) =>
  all[i - 1] === "--prefix" ? [a]
  : all[i - 1] === "--scope" ? readFileSync(join(ROOT, a), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
  : []);
const files = () =>
  execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean)
    .filter((f) => !SKIP.some((r) => r.test(f)))
    .filter((f) => !PREFIXES.length || PREFIXES.some((p) => f.startsWith(p)));
const isCode = (f) => /\.(ts|tsx|mts|cts)$/.test(f) && !f.endsWith(".d.ts") && f !== "lib/database.types.ts";
const save = (name, data) => { writeFileSync(join(OUT, name), JSON.stringify(data, null, 1)); return join(OUT, name); };

function scanPaths() {
  const segs = new Map(); // path prefix -> { segment, pt, files }
  for (const f of files()) {
    const parts = f.split("/");
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      const prefix = parts.slice(0, i + 1).join("/");
      if (/^\(.*\)$|^\[.*\]$/.test(seg)) continue; // route groups / dynamic params
      const bare = seg.replace(/\.(test|spec|leitura)?\.?(tsx?|mjs|cjs|js|json|md|sh|sql|ps1|ya?ml)$/, "");
      const pw = ptWords(splitIdent(bare));
      if (!pw.length) continue;
      const e = segs.get(prefix) ?? { path: prefix, segment: seg, isDir: i < parts.length - 1, pt: pw, files: 0 };
      e.files++;
      segs.set(prefix, e);
    }
  }
  const list = [...segs.values()].sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
  return { count: list.length, dirs: list.filter((x) => x.isDir).length, file: save("paths.json", list) };
}

function forEachSource(fn) {
  for (const rel of files().filter(isCode)) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    fn(rel, sf, src);
  }
}

function scanIdentifiers() {
  const out = [];
  forEachSource((rel, sf) => {
    const visit = (n) => {
      const name = n.name;
      if (name && ts.isIdentifier(name) && (ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) ||
          ts.isTypeAliasDeclaration(n) || ts.isEnumDeclaration(n) || ts.isVariableDeclaration(n) || ts.isParameter(n) ||
          ts.isMethodDeclaration(n) || ts.isBindingElement(n))) {
        if (isPtIdent(name.text)) {
          // exported = the declaration itself carries `export` (directly, or via its `export const` statement).
          // Parameters and destructured bindings are never exported, even inside an exported function.
          let exported = false;
          if (!ts.isParameter(n) && !ts.isBindingElement(n)) {
            const holder = ts.isVariableDeclaration(n) ? n.parent?.parent : n; // VariableDeclaration → List → Statement
            exported = !!holder && ts.canHaveModifiers(holder) && (ts.getModifiers(holder) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
          }
          out.push({ file: rel, name: name.text, kind: ts.SyntaxKind[n.kind], exported, line: sf.getLineAndCharacterOfPosition(name.getStart()).line + 1 });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  });
  const exported = out.filter((x) => x.exported);
  const uniqueNames = new Set(out.map((x) => x.name)).size;
  return { declarations: out.length, exported: exported.length, uniqueNames, file: save("identifiers.json", out) };
}

function scanComments() {
  const out = [];
  forEachSource((rel, sf, src) => {
    const seen = new Set();
    const scan = (pos) => {
      for (const r of [...(ts.getLeadingCommentRanges(src, pos) ?? []), ...(ts.getTrailingCommentRanges(src, pos) ?? [])]) {
        if (seen.has(r.pos)) continue;
        seen.add(r.pos);
        const text = src.slice(r.pos, r.end);
        if (isPtText(text)) out.push({ file: rel, pos: r.pos, text });
      }
    };
    const visit = (n) => { scan(n.getFullStart()); ts.forEachChild(n, visit); };
    visit(sf);
    scan(sf.getEnd());
  });
  const byFile = new Set(out.map((x) => x.file)).size;
  return { comments: out.length, files: byFile, file: save("comments.json", out) };
}

function scanText(prefix = "") {
  const out = [];
  for (const rel of files().filter((f) => f.startsWith(prefix) && /\.(md|mdx|sql|sh|ps1|ya?ml|txt)$/.test(f))) {
    readFileSync(join(ROOT, rel), "utf8").split("\n").forEach((l, i) => { if (isPtText(l)) out.push({ file: rel, line: i + 1, text: l.slice(0, 200) }); });
  }
  return { lines: out.length, files: new Set(out.map((x) => x.file)).size, file: save("text.json", out) };
}

const mode = process.argv[2] ?? "summary";
if (mode === "paths") console.log(scanPaths());
else if (mode === "identifiers") console.log(scanIdentifiers());
else if (mode === "comments") console.log(scanComments());
else if (mode === "text") console.log(scanText(process.argv[3]?.startsWith("--") ? "" : process.argv[3]));
else if (mode === "local-identifiers") {
  // non-exported declarations only: what a parallel ticket may rename inside its own files
  const r = scanIdentifiers();
  const all = JSON.parse(readFileSync(r.file, "utf8")).filter((x) => !x.exported);
  console.log({ localDeclarations: all.length, files: new Set(all.map((x) => x.file)).size, file: save("local-identifiers.json", all) });
}
else console.log({ vocab: VOC.size, paths: scanPaths(), identifiers: scanIdentifiers(), comments: scanComments(), text: scanText() });
