import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import {
  ehClienteDeServico,
  nomesDoClienteAdmin,
  passosDaCadeia,
  raizDaCadeia,
} from "./helpers/cliente-admin";
import { RAIZ_DO_REPO, arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const RAIZES = ["app", "lib", "workers"] as const;


const FILTERS = new Set([
  "eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is", "in", "contains",
  "containedBy", "overlaps", "or", "and", "filter", "match", "not", "textSearch",
]);

const CREATE_ROW = new Set(["insert", "upsert"]);

const COLUMN_OF_TENANT = "organization_id";

const PLATFORM: readonly { caminho: string; motivo: string }[] = [
  {
    caminho: "app/api/v1/admin/",
    motivo:
      "Painel de plataforma: lê e opera vários tenants de propósito (tenants, " +
      "users, inbox, incidents, audit, lgpd, usage, impersonate), e é guardado " +
      "por papel de plataforma — não por RLS de organização.",
  },
];

const WITHOUT_FILTER_RELEASED: readonly { arquivo: string; tabela: string; motivo: string }[] = [
  {
    arquivo: "app/admin/(protected)/extensoes/page.tsx",
    tabela: "organization_extensions",
    motivo:
      "A pergunta É cross-tenant: 'em quantas empresas esta extensão está ligada'. O " +
      "`select` traz apenas `installation_id,enabled` — nenhum nome, nenhum dado de " +
      "cliente, nenhuma coluna que identifique a organização —, e a tela mostra a " +
      "CONTAGEM, não a lista. Filtrar por uma organização responderia outra pergunta. " +
      "O gate é de papel, como nas irmãs de `/admin`: `is_platform_admin` no topo da " +
      "página e `notFound()` para o resto. " +
      "⚠️ A dispensa VENCE se a tela passar a mostrar QUAIS empresas: aí o `select` " +
      "carrega `organization_id` e volta a ser leitura de dado de inquilino, que " +
      "precisa de decisão própria sobre o que o dono da instalação pode ver.",
  },
];

const ESTEIRAS: readonly { caminho: string; motivo: string }[] = [
  {
    caminho: "app/api/v1/cron/",
    motivo:
      "Cron varre a instalação inteira e age sobre a linha que acabou de ler. " +
      "Guardado pelo segredo do cron e pela R2.",
  },
  {
    caminho: "workers/voice-agent/",
    motivo:
      "O Asterisk entrega só o id do canal. A linha de voice_calls é achada por " +
      "ele, e as escritas seguintes usam o id que essa leitura devolveu.",
  },
  {
    caminho: "lib/lgpd/storage-redaction-queue.ts",
    motivo:
      "Fila de remoção de mídia: cada item é processado pelo id que o próprio " +
      "processador acabou de reivindicar.",
  },
];

const KEY_WITHOUT_TENANT_RELEASED: readonly { arquivo: string; tabela: string; motivo: string }[] = [
  {
    arquivo: "app/api/v1/ai/skills/[name]/route.ts",
    tabela: "skill_versions",
    motivo:
      "Versão de plataforma tem organization_id nulo. O id vem de skill_pointers, " +
      "lido com filtro de organização logo acima.",
  },
  {
    arquivo: "app/api/v1/ai/skills/route.ts",
    tabela: "skill_versions",
    motivo:
      "Mesma razão: os ids vêm dos pointers da organização e dos de plataforma " +
      "(organization_id nulo).",
  },
  {
    arquivo: "app/app/ai/skills/page.tsx",
    tabela: "skill_versions",
    motivo:
      "Mesma leitura da API de skills, feita no servidor da página.",
  },
  {
    arquivo: "lib/extensions/service.ts",
    tabela: "extension_operations",
    motivo:
      "Operação de extensão é da instalação, com organization_id nulo nas de " +
      "plataforma. A rota de revert é guardada por papel de plataforma.",
  },
];

interface Chain {
  arquivo: string;
  linha: number;
  tabela: string;
  cliente: string;

  criaLinha: boolean;

  filtra: boolean;

  carregaOTenant: boolean;
}

function filesOfSchema(): string[] {
  const dir = path.join(RAIZ_DO_REPO, "supabase", "migrations");
  let migrations: string[] = [];
  try {
    migrations = readdirSync(dir).filter((n) => n.endsWith(".sql"));
  } catch {
    migrations = [];
  }
  return ["supabase/baseline.sql", ...migrations.sort().map((n) => `supabase/migrations/${n}`)];
}

function tablesTenantAware(): Set<string> {
  const names = new Set<string>();
  for (const rel of filesOfSchema()) {
    let sql = "";
    try {
      sql = readFileSync(path.join(RAIZ_DO_REPO, rel), "utf8");
    } catch {
      continue;
    }
    for (const m of sql.matchAll(
      /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s*\(([\s\S]*?)\n\);/gi,
    )) {
      if (/\borganization_id\b/.test(m[2] ?? "")) names.add(m[1] ?? "");
    }
    for (const m of sql.matchAll(
      /alter\s+table\s+(?:only\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?[\s\S]{0,400}?add\s+column\s+(?:if\s+not\s+exists\s+)?"?organization_id"?/gi,
    )) {
      names.add(m[1] ?? "");
    }
  }
  names.delete("");
  return names;
}


function identifiers(inValue: ts.Expression, acc: Set<string>): void {
  if (ts.isIdentifier(inValue)) {
    acc.add(inValue.text);
    return;
  }
  if (ts.isArrayLiteralExpression(inValue)) {
    for (const e of inValue.elements) identifiers(e, acc);
    return;
  }
  if (ts.isObjectLiteralExpression(inValue)) {
    for (const p of inValue.properties) {
      if (ts.isSpreadAssignment(p)) identifiers(p.expression, acc);
      else if (ts.isPropertyAssignment(p)) identifiers(p.initializer, acc);
      else if (ts.isShorthandPropertyAssignment(p)) acc.add(p.name.text);
    }
    return;
  }
  if (ts.isCallExpression(inValue)) {
    for (const a of inValue.arguments) identifiers(a, acc);
    return;
  }
  if (ts.isPropertyAccessExpression(inValue)) identifiers(inValue.expression, acc);
}

function textOfDeclaration(source: ts.SourceFile, name: string): string {
  let text = "";
  const visitar = (inValue: ts.Node): void => {
    if (
      ts.isVariableDeclaration(inValue) &&
      ts.isIdentifier(inValue.name) &&
      inValue.name.text === name &&
      inValue.initializer !== undefined
    ) {
      text += `${inValue.initializer.getText(source)}\n`;
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);
  return text;
}

function analyze(pathLocal: string, ofTenant: ReadonlySet<string>): Chain[] {
  const text = readFileSync(pathLocal, "utf8");
  if (!text.includes("createAdminClient")) return [];

  const source = ts.createSourceFile(pathLocal, text, ts.ScriptTarget.Latest, true);
  const admins = nomesDoClienteAdmin(source);
  const cadeias: Chain[] = [];

  const visitar = (inValue: ts.Node): void => {
    if (
      ts.isCallExpression(inValue) &&
      ts.isPropertyAccessExpression(inValue.expression) &&
      inValue.expression.name.text === "from"
    ) {
      const argument = inValue.arguments[0];
      const receptor = inValue.expression.expression;
      if (
        argument !== undefined &&
        ts.isStringLiteral(argument) &&
        ofTenant.has(argument.text) &&
        ehClienteDeServico(receptor, admins)
      ) {
        const steps = passosDaCadeia(inValue);
        const withArgument = steps.filter((p) => p.chamada.arguments.length > 0);
        const filters = withArgument.some((p) => FILTERS.has(p.metodo));
        const createsRow = steps.some((p) => CREATE_ROW.has(p.metodo));

        const last = steps.length > 0 ? (steps[steps.length - 1] as { chamada: ts.CallExpression }) : null;
        const end = last === null ? inValue.getEnd() : last.chamada.getEnd();
        const textOfChain = source.text.slice(inValue.getStart(), end);

        let loadsTenant = textOfChain.includes(COLUMN_OF_TENANT);
        if (!loadsTenant) {
          const names = new Set<string>();
          for (const p of withArgument) {
            const first = p.chamada.arguments[0];
            if (first !== undefined) identifiers(first, names);
          }
          for (const name of names) {
            if (textOfDeclaration(source, name).includes(COLUMN_OF_TENANT)) {
              loadsTenant = true;
              break;
            }
          }
        }

        cadeias.push({
          arquivo: caminhoRelativo(pathLocal),
          linha: source.getLineAndCharacterOfPosition(inValue.getStart()).line + 1,
          tabela: argument.text,
          cliente: raizDaCadeia(receptor) ?? "(inline)",
          criaLinha: createsRow,
          filtra: filters,
          carregaOTenant: loadsTenant,
        });
      }
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(source);
  return cadeias;
}

const OF_TENANT = tablesTenantAware();
const FILES = arquivosDeCodigo(RAIZES);
const CADEIAS = FILES.flatMap((a) => analyze(a, OF_TENANT));

const inPlatform = (c: Chain): boolean => PLATFORM.some((p) => c.arquivo.startsWith(p.caminho));


const describeChain = (c: Chain): string => `${c.arquivo}:${c.linha} ${c.tabela}`;

const writesWithoutTenant = CADEIAS.filter((c) => c.criaLinha && !c.carregaOTenant);
const withoutFilterNone = CADEIAS.filter((c) => !c.criaLinha && !c.filtra && !c.carregaOTenant)
  .filter((c) => !inPlatform(c))
  .filter((c) => !WITHOUT_FILTER_RELEASED.some((e) => e.arquivo === c.arquivo && e.tabela === c.tabela));

const emEsteira = (c: Chain): boolean => ESTEIRAS.some((e) => c.arquivo.startsWith(e.caminho));


const byKeyWithoutTenant = CADEIAS.filter((c) => !c.criaLinha && c.filtra && !c.carregaOTenant);


const keyWithoutTenant = byKeyWithoutTenant
  .filter((c) => !inPlatform(c))
  .filter((c) => !emEsteira(c))
  .filter((c) => !KEY_WITHOUT_TENANT_RELEASED.some((e) => e.arquivo === c.arquivo && e.tabela === c.tabela));

describe("the service client also responds to the tenant", () => {
  it("the scan sees the schema and files (vacuity guard)", () => {
    expect(FILES.length).toBeGreaterThan(500);
    expect(OF_TENANT.size).toBeGreaterThan(50);
    expect(OF_TENANT.has("conversations")).toBe(true);
    expect(OF_TENANT.has("messages")).toBe(true);
  });

  it("the scan sees who gets the service customer (positive control)", () => {
    const withAdmin = FILES.filter(
      (a) => nomesDoClienteAdmin(ts.createSourceFile(a, readFileSync(a, "utf8"), ts.ScriptTarget.Latest, true)).size > 0,
    );
    expect(withAdmin.length).toBeGreaterThan(100);
    expect(CADEIAS.length, "nenhuma cadeia de service role medida — a régua cegou").toBeGreaterThan(80);
  });

  it("scan recognizes the payload carrying the tenant (positive control)", () => {
    const gemeo = CADEIAS.find(
      (c) => c.arquivo === "workers/ai-response-worker.ts" && c.tabela === "messages" && c.criaLinha,
    );
    expect(gemeo, "a inserção da mensagem no worker sumiu — a régua perdeu a referência").toBeDefined();
    expect(gemeo?.carregaOTenant).toBe(true);
  });

  it("R1: no new rows enter the tenant-aware table without the tenant", () => {
    expect(
      writesWithoutTenant.map(describeChain),
      "Cadeia de service role que CRIA linha em tabela com `organization_id` sem " +
        "carregar o tenant. A RLS não vai barrar — o service role a contorna por " +
        `desenho. Ponha \`${COLUMN_OF_TENANT}\` no payload (ou no \`onConflict\`) do que ` +
        "está sendo inserido, resolvido de fonte confiável.",
    ).toEqual([]);
  });

  it("R2: No service role string scans tenant-aware table without filter", () => {
    expect(
      withoutFilterNone.map(describeChain),
      "Cadeia de service role sem filtro NENHUM: ela alcança a tabela inteira, de " +
        "todos os tenants. Filtre pela coluna que amarra a linha ao escopo já " +
        'validado (`.eq("organization_id", …)` ou a chave do agregado) — ou ' +
        "declare a superfície em PLATAFORMA/SEM_FILTRO_LIBERADO com a razão escrita.",
    ).toEqual([]);
  });

  it("R3: service role chain by key loads the tenant where it is known", () => {
    expect(
      keyWithoutTenant.map(describeChain),
      "Cadeia de service role que filtra por OUTRA coluna sem `organization_id`: um id adivinhado " +
        "ou vindo do body alcança a linha de outra organização. Acrescente " +
        '`.eq("organization_id", …)` com a organização já resolvida (sessão, token, fonte do ' +
        "webhook), ou declare em ESTEIRAS / CHAVE_SEM_TENANT_LIBERADA com a razão escrita.",
    ).toEqual([]);
  });

  it("the declarations remain valid and without an orphan name", () => {
    for (const p of PLATFORM) {
      const alcancadas = CADEIAS.filter((c) => c.arquivo.startsWith(p.caminho));
      expect(
        alcancadas.length,
        `\`${p.caminho}\` está declarada como superfície de plataforma e não tem mais cadeia nenhuma — remova a declaração`,
      ).toBeGreaterThan(0);
      expect(p.motivo.trim().length, `declaração sem razão escrita: ${p.caminho}`).toBeGreaterThan(20);
    }
    for (const e of WITHOUT_FILTER_RELEASED) {
      const find = CADEIAS.find((c) => c.arquivo === e.arquivo && c.tabela === e.tabela && !c.filtra);
      expect(
        find,
        `exceção órfã: \`${e.arquivo}\` já não alcança \`${e.tabela}\` sem filtro — remova de SEM_FILTRO_LIBERADO`,
      ).toBeDefined();
      expect(e.motivo.trim().length, `exceção sem razão escrita: ${e.arquivo}`).toBeGreaterThan(20);
    }
    for (const e of ESTEIRAS) {
      const alcancadas = byKeyWithoutTenant.filter(
        (c) => !inPlatform(c) && c.arquivo.startsWith(e.caminho),
      );
      expect(
        alcancadas.length,
        `esteira órfã: \`${e.caminho}\` não alcança mais nenhuma cadeia por chave sem tenant — remova de ESTEIRAS`,
      ).toBeGreaterThan(0);
      expect(e.motivo.trim().length, `esteira sem razão escrita: ${e.caminho}`).toBeGreaterThan(20);
    }
    for (const e of KEY_WITHOUT_TENANT_RELEASED) {
      const find = byKeyWithoutTenant.find((c) => c.arquivo === e.arquivo && c.tabela === e.tabela);
      expect(
        find,
        `exceção órfã: \`${e.arquivo}\` já não alcança \`${e.tabela}\` sem o tenant — remova de CHAVE_SEM_TENANT_LIBERADA`,
      ).toBeDefined();
      expect(e.motivo.trim().length, `exceção sem razão escrita: ${e.arquivo}`).toBeGreaterThan(20);
    }
  });
});
