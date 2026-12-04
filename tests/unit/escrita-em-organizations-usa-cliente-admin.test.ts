import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";
import {
  caminhoDaCadeia,
  caminhosDoClienteAdmin,
  ehReceptorAdmin,
  escopoDeTipos,
  nomesDoClienteAdmin,
  raizDaCadeia,
} from "./helpers/cliente-admin";

const RAIZES = ["app", "lib", "workers"] as const;
const MUTATIONS = new Set(["update", "insert", "upsert", "delete"]);

const RELEASED = new Map<string, string>([
  [
    "lib/auth/provision.ts",
    "cria a organização no provisionamento, antes de existir membro — não há " +
      "sessão de tenant para a RLS avaliar, e o cliente já é o de serviço.",
  ],
]);

interface Find {
  arquivo: string;
  linha: number;
  cliente: string;
  metodo: string;
}

function writesInOrganizations(path: string): Find[] {
  const text = readFileSync(path, "utf8");
  if (!text.includes('from("organizations")')) return [];

  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const achados = achadosInSource(source, caminhoRelativo(path));
  return achados;
}

function achadosInSource(source: ts.SourceFile, file: string): Find[] {
  const scope = escopoDeTipos(source);
  const paths = caminhosDoClienteAdmin(source);
  const achados: Find[] = [];

  const visitar = (inValue: ts.Node): void => {

    if (
      ts.isCallExpression(inValue) &&
      ts.isPropertyAccessExpression(inValue.expression) &&
      MUTATIONS.has(inValue.expression.name.text)
    ) {
      const target = inValue.expression.expression;
      const argumentDoFrom = ts.isCallExpression(target) ? target.arguments[0] : undefined;
      if (
        ts.isCallExpression(target) &&
        ts.isPropertyAccessExpression(target.expression) &&
        target.expression.name.text === "from" &&
        target.arguments.length === 1 &&
        argumentDoFrom !== undefined &&
        ts.isStringLiteral(argumentDoFrom) &&
        argumentDoFrom.text === "organizations"
      ) {
        const receptor = target.expression.expression;
        const root = raizDaCadeia(receptor);
        const path = caminhoDaCadeia(receptor);
        const ofService = ehReceptorAdmin(receptor, source, scope, paths);
        if (root !== null && !ofService) {
          achados.push({
            arquivo: file,
            linha: source.getLineAndCharacterOfPosition(inValue.getStart()).line + 1,
            cliente: path ?? root,
            metodo: inValue.expression.name.text,
          });
        }
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);
  return achados;
}

const FILES = arquivosDeCodigo(RAIZES);


const sourceOf = (code: string): ts.SourceFile =>
  ts.createSourceFile("sintetico.ts", code, ts.ScriptTarget.Latest, true);

const MATTERS_FACTORY = 'import type { createAdminClient } from "@/lib/supabase/admin";\n';
const MATTERS_SESSION = 'import type { createClient } from "@/lib/supabase/server";\n';
const MUTATES = 'await p.admin.from("organizations").update({ settings }).eq("id", p.orgId);';

const MUTATES_BY_CUSTOMER_PAST =
  'await cliente.from("organizations").update({ settings }).eq("id", orgId);';


const MODULE_ALIAS_CUSTOMER_ADMIN = "@/lib/waha/ingest";

const FIXTURE_GREEN = "@/tests/fixtures/escrita-em-organizations/verde/cliente";
const FIXTURE_RED = "@/tests/fixtures/escrita-em-organizations/vermelha/cliente";

describe("all writing to `organizations` goes through the admin client", () => {
  it("CONTROL: the scan sees the files that touch the table", () => {
    expect(FILES.length).toBeGreaterThan(500);
    const touch = FILES.filter((a) => readFileSync(a, "utf8").includes('from("organizations")'));
    expect(
      touch.length,
      "zero arquivos tocando `organizations` é indistinguível de 'está tudo em ordem' — a sonda cegou",
    ).toBeGreaterThan(20);
  });

  it("CONTROL: The identifier resolver recognizes the current standard", () => {
    const gemeo = FILES.find((a) => caminhoRelativo(a) === "app/actions/auth/politicaDeMfa.ts");
    expect(gemeo, "o gêmeo que escreve o MESMO jsonb sumiu — a sonda perdeu a referência").toBeDefined();
    expect(writesInOrganizations(gemeo as string)).toEqual([]);
  });

  it("CONTROL: admin client received by parameter is accepted — typed here, imported, inherited or passed", () => {
    const accepted: readonly { forma: string; codigo: string }[] = [
      {
        forma: "propriedade de `interface` (a forma de `lib/ai/pontos/padrao-da-organizacao.ts`)",
        codigo:
          MATTERS_FACTORY +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          `export async function gravar(p: Pedido, settings: unknown) { ${MUTATES} }`,
      },
      {
        forma: "propriedade de tipo de objeto inline",
        codigo:
          MATTERS_FACTORY +
          "export async function gravar(p: { admin: ReturnType<typeof createAdminClient>; orgId: string }, settings: unknown) " +
          `{ ${MUTATES} }`,
      },
      {
        forma: "parâmetro direto",
        codigo:
          MATTERS_FACTORY +
          "export async function gravar(admin: ReturnType<typeof createAdminClient>, orgId: string, settings: unknown) " +
          '{ await admin.from("organizations").update({ settings }).eq("id", orgId); }',
      },
      {
        forma: "parâmetro por `type` local (a forma de `lib/channels/pos-entrada.ts`)",
        codigo:
          MATTERS_FACTORY +
          "type Admin = ReturnType<typeof createAdminClient>;\n" +
          "export async function gravar(admin: Admin, orgId: string, settings: unknown) " +
          '{ await admin.from("organizations").update({ settings }).eq("id", orgId); }',
      },
      {
        forma: "parâmetro desestruturado",
        codigo:
          MATTERS_FACTORY +
          "export async function gravar({ admin, orgId }: { admin: ReturnType<typeof createAdminClient>; orgId: string }, settings: unknown) " +
          '{ await admin.from("organizations").update({ settings }).eq("id", orgId); }',
      },
      {
        forma: `alias de tipo IMPORTADO de outro arquivo (o \`${MODULE_ALIAS_CUSTOMER_ADMIN}\` da issue)`,
        codigo:
          `import type { Admin } from "${MODULE_ALIAS_CUSTOMER_ADMIN}";\n` +
          "export async function gravar(admin: Admin, orgId: string, settings: unknown) " +
          '{ await admin.from("organizations").update({ settings }).eq("id", orgId); }',
      },
      {
        forma: "`interface` IMPORTADA que herda o cliente por `extends` (dois saltos)",
        codigo:
          `import type { Pedido } from "${FIXTURE_GREEN}";\n` +
          `export async function gravar(p: Pedido, settings: unknown) { ${MUTATES} }`,
      },
      {
        forma: "`interface` deste arquivo que ESTENDE a que tem o cliente admin",
        codigo:
          MATTERS_FACTORY +
          "interface ComAdmin { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "interface Pedido extends ComAdmin { settings: unknown }\n" +
          `export async function gravar(p: Pedido, settings: unknown) { ${MUTATES} }`,
      },
      {
        forma: "cliente passado de uma função para outra (o receptor recebe SEM anotação: a chamada prova)",
        codigo:
          MATTERS_FACTORY +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "async function aplicar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(p: Pedido, settings: unknown) " +
          "{ await aplicar(p.admin, p.orgId, settings); }",
      },
      {
        forma: "cliente passado por DUAS funções (cada passagem provada pela chamada dela)",
        codigo:
          MATTERS_FACTORY +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "async function executar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "async function aplicar(cliente, orgId: string, settings: unknown) " +
          "{ await executar(cliente, orgId, settings); }\n" +
          "export async function gravar(p: Pedido, settings: unknown) " +
          "{ await aplicar(p.admin, p.orgId, settings); }",
      },
      {
        forma: "cliente criado AQUI e passado a uma função local (a forma literal do item 3)",
        codigo:
          MATTERS_FACTORY +
          "const admin = createAdminClient();\n" +
          "async function aplicar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(orgId: string, settings: unknown) " +
          "{ await aplicar(admin, orgId, settings); }",
      },
      {
        forma: "chamada encadeada `.schema(\"public\")` a partir do cliente admin criado aqui",
        codigo:
          MATTERS_FACTORY +
          "const admin = createAdminClient();\n" +
          "export async function gravar(orgId: string, settings: unknown) {\n" +
          '  await admin.schema("public").from("organizations").update({ settings }).eq("id", orgId);\n' +
          "}",
      },
    ];
    for (const { forma: shape, codigo: code } of accepted) {
      expect.soft(
        achadosInSource(sourceOf(code), "sintetico.ts"),
        `${shape}: o cliente admin chegou TIPADO e a cerca acusou escrita irregular — ` +
          "é o falso vermelho que o PR #1017 pagou",
      ).toEqual([]);
    }
  });

  it("CONTROL: `admin` which is not ADMIN by TYPE remains disapproved", () => {
    const reprovados: readonly { forma: string; codigo: string; esperado?: readonly string[] }[] = [
      {
        forma: "cliente de SESSÃO criado no próprio arquivo",
        codigo:
          MATTERS_SESSION +
          "export async function gravar(orgId: string, settings: unknown) " +
          '{ const p = { admin: await createClient() }; await p.admin.from("organizations").update({ settings }).eq("id", orgId); }',
      },
      {
        forma: "parâmetro `admin` tipado como cliente de SESSÃO, num arquivo que importa a fábrica admin",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "interface DoServico { admin: ReturnType<typeof createAdminClient> }\n" +
          "interface DaSessao { admin: Awaited<ReturnType<typeof createClient>>; orgId: string }\n" +
          "export function naoUsada(_p: DoServico): void {}\n" +
          `export async function gravar(p: DaSessao, settings: unknown) { ${MUTATES} }`,
      },
      {
        forma: "parâmetro `admin` tipado `any`",
        codigo:
          MATTERS_FACTORY +
          "export async function gravar(p: { admin: any; orgId: string }, settings: unknown) " +
          `{ ${MUTATES} }`,
      },
      {
        forma: "parâmetro `admin` SEM anotação de tipo",
        codigo:
          MATTERS_FACTORY +
          `export async function gravar(p, settings) { ${MUTATES} }`,
      },
      {
        forma: "alias IMPORTADO de outro arquivo cujo tipo é o de SESSÃO (o import compra o nome, não o tipo)",
        codigo:
          `import type { Admin } from "${FIXTURE_RED}";\n` +
          "export async function gravar(admin: Admin, orgId: string, settings: unknown) " +
          '{ await admin.from("organizations").update({ settings }).eq("id", orgId); }',
        esperado: ["admin.update"],
      },
      {
        forma: "`extends` que herda o cliente de SESSÃO (seguir a herança não é liberar por ela)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "interface ComAdminDeSessao { admin: Awaited<ReturnType<typeof createClient>>; orgId: string }\n" +
          "interface Pedido extends ComAdminDeSessao { settings: unknown }\n" +
          `export async function gravar(p: Pedido, settings: unknown) { ${MUTATES} }`,
      },
      {
        forma: "cliente de SESSÃO passado de uma função para outra (a chamada prova o contrário)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "export function naoUsada(_p: Pedido): void {}\n" +
          "async function aplicar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(orgId: string, settings: unknown) " +
          "{ const sessao = await createClient(); await aplicar(sessao, orgId, settings); }",
        esperado: ["cliente.update"],
      },
      {
        forma: "a MESMA função chamada com admin num lugar e com SESSÃO noutro (`every`, não `some`)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "async function aplicar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(p: Pedido, settings: unknown) " +
          "{ await aplicar(p.admin, p.orgId, settings); }\n" +
          "export async function vazar(orgId: string, settings: unknown) " +
          "{ const sessao = await createClient(); await aplicar(sessao, orgId, settings); }",
        esperado: ["cliente.update"],
      },
      {
        forma: "função EXPORTADA como receptora sem anotação (outro arquivo pode chamá-la: a cerca acusa)",
        codigo:
          MATTERS_FACTORY +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "export async function aplicar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(p: Pedido, settings: unknown) " +
          "{ await aplicar(p.admin, p.orgId, settings); }",
        esperado: ["cliente.update"],
      },
      {
        forma:
          "o MESMO nome de parâmetro provado numa função e NÃO provado noutra (o caminho é do " +
          "ARQUIVO: o nome inteiro fica fora e as DUAS escritas são acusadas)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "interface Pedido { admin: ReturnType<typeof createAdminClient>; orgId: string }\n" +
          "async function aplicar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "async function vazar(cliente, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(p: Pedido, settings: unknown) " +
          "{ await aplicar(p.admin, p.orgId, settings); }\n" +
          "export async function outro(orgId: string, settings: unknown) " +
          "{ const sessao = await createClient(); await vazar(sessao, orgId, settings); }",
        esperado: ["cliente.update", "cliente.update"],
      },
      {
        forma: "F1d: valor padrão com local homônimo de sessão noutra função (escopo léxico)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "async function aplicar(cliente = admin, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function gravar(orgId: string, settings: unknown) " +
          "{ await aplicar(admin, orgId, settings); }\n" +
          "export async function vazar(orgId: string, settings: unknown) " +
          `{ const cliente = await createClient(); ${MUTATES_BY_CUSTOMER_PAST} }`,
        esperado: ["cliente.update"],
      },
      {
        forma: "F2d: valor padrão com export { aplicar } (função exportada por declaração nomeada)",
        codigo:
          MATTERS_FACTORY +
          "const admin = createAdminClient();\n" +
          "async function aplicar(cliente = admin, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export { aplicar };\n" +
          "export async function gravar(orgId: string, settings: unknown) " +
          "{ await aplicar(admin, orgId, settings); }",
        esperado: ["cliente.update"],
      },
      {
        forma: "F2d2: valor padrão com export default aplicar (função exportada como default)",
        codigo:
          MATTERS_FACTORY +
          "const admin = createAdminClient();\n" +
          "async function aplicar(cliente = admin, orgId = \"\", settings: unknown = null) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export default aplicar;\n" +
          "export async function gravar(orgId: string, settings: unknown) " +
          "{ await aplicar(admin, orgId, settings); }",
        esperado: ["cliente.update"],
      },
      {
        forma: "funções homônimas com valor padrão (ordem a depois b: escopo da função vs arquivo)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "export async function a(orgId: string, settings: unknown) {\n" +
          '  const run = async (cliente = admin) => { await cliente.from("organizations").update({ settings }).eq("id", orgId); };\n' +
          "  await run();\n" +
          "}\n" +
          "export async function b(orgId: string, settings: unknown) {\n" +
          "  const sessao = await createClient();\n" +
          '  const run = async (cliente = sessao) => { await cliente.from("organizations").update({ settings }).eq("id", orgId); };\n' +
          "  await run();\n" +
          "}",
        esperado: ["cliente.update", "cliente.update"],
      },
      {
        forma: "funções homônimas com valor padrão (ordem b depois a: independência de ordem)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "export async function b(orgId: string, settings: unknown) {\n" +
          "  const sessao = await createClient();\n" +
          '  const run = async (cliente = sessao) => { await cliente.from("organizations").update({ settings }).eq("id", orgId); };\n' +
          "  await run();\n" +
          "}\n" +
          "export async function a(orgId: string, settings: unknown) {\n" +
          '  const run = async (cliente = admin) => { await cliente.from("organizations").update({ settings }).eq("id", orgId); };\n' +
          "  await run();\n" +
          "}",
        esperado: ["cliente.update", "cliente.update"],
      },
      {
        forma:
          "valor padrão aponta para uma local de SESSÃO homônima do admin do módulo " +
          "(vale a declaração que o nome alcança, não o nome no arquivo)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "export async function b(orgId: string, settings: unknown) {\n" +
          "  const admin = await createClient();\n" +
          `  const run = async (cliente = admin) => { ${MUTATES_BY_CUSTOMER_PAST} };\n` +
          "  await run();\n" +
          "}",
        esperado: ["cliente.update"],
      },
      {
        forma: "argumento é uma local de SESSÃO homônima do admin do módulo",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "async function aplicar(cliente = admin, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function vazar(orgId: string, settings: unknown) " +
          "{ const admin = await createClient(); await aplicar(admin, orgId, settings); }",
        esperado: ["cliente.update"],
      },
      {
        forma: "argumento `admin.schema(...)` sobre uma local de SESSÃO homônima do admin do módulo",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "async function aplicar(cliente = admin, orgId: string, settings: unknown) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function vazar(orgId: string, settings: unknown) " +
          '{ const admin = await createClient(); await aplicar(admin.schema("public"), orgId, settings); }',
        esperado: ["cliente.update"],
      },
      {
        forma:
          "chamada com spread omite o argumento na posição, mas o spread entrega o cliente de SESSÃO " +
          "(o valor padrão não pode provar)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "async function aplicar(orgId: string, settings: unknown, cliente = admin) " +
          `{ ${MUTATES_BY_CUSTOMER_PAST} }\n` +
          "export async function vazar(orgId: string, settings: unknown) " +
          "{ const sessao = await createClient(); const args = [orgId, settings, sessao] as const; await aplicar(...args); }",
        esperado: ["cliente.update"],
      },
      {
        forma:
          "closure com valor padrão escrita ANTES da local de SESSÃO homônima do admin do módulo " +
          "(const vale para o bloco inteiro: a posição não devolve o nome ao módulo)",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const admin = createAdminClient();\n" +
          "export async function b(orgId: string, settings: unknown) {\n" +
          `  const run = async (cliente = admin) => { ${MUTATES_BY_CUSTOMER_PAST} };\n` +
          "  const admin = await createClient();\n" +
          "  await run();\n" +
          "}",
        esperado: ["cliente.update"],
      },
      {
        forma:
          "closure escreve com um APELIDO do admin do módulo, sombreado depois no mesmo bloco " +
          "por um cliente de SESSÃO",
        codigo:
          MATTERS_FACTORY +
          MATTERS_SESSION +
          "const servico = createAdminClient();\n" +
          "const cliente = servico;\n" +
          "export async function b(orgId: string, settings: unknown) {\n" +
          `  const run = async () => { ${MUTATES_BY_CUSTOMER_PAST} };\n` +
          "  const cliente = await createClient();\n" +
          "  await run();\n" +
          "}",
        esperado: ["cliente.update"],
      },
    ];
    for (const { forma: shape, codigo: code, esperado: expected = ["p.admin.update"] } of reprovados) {


      expect.soft(
        achadosInSource(sourceOf(code), "sintetico.ts").map((a) => `${a.cliente}.${a.metodo}`),
        `${shape}: a cerca deixou passar. O reconhecimento do parâmetro tem de ser ` +
          "prova de TIPO — se o nome basta, escrever em `organizations` por baixo da " +
          "cerca custa renomear uma variável, e a falha devolve SUCESSO com zero linhas.",
      ).toEqual(expected);
    }
  });

  it("no file writes with session client", () => {
    const achados = FILES.flatMap(writesInOrganizations).filter(
      (a) => !RELEASED.has(a.arquivo),
    );
    expect(
      achados,
      "Escrita em `organizations` com cliente de sessão. A RLS só deixa escrever " +
        "platform admin, então isto casa ZERO linhas e o PostgREST devolve SUCESSO — " +
        "a tela diz 'salvo' e nada foi gravado. Troque por `createAdminClient()` e " +
        "mantenha o filtro de tenant explícito (`.eq(\"id\", org.orgId)`), que com o " +
        "service role passa a ser responsabilidade deste arquivo.",
    ).toEqual([]);
  });

  it("the list of released people does not have an orphan name", () => {
    for (const file of RELEASED.keys()) {
      const there = FILES.some((a) => caminhoRelativo(a) === file);
      expect(there, `\`${file}\` está liberado e não existe mais — a lista só encolhe`).toBe(true);
    }
  });
});
