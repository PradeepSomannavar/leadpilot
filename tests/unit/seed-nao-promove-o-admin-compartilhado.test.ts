import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const DIR = path.join(process.cwd(), "scripts");

const PERMITIDOS: readonly string[] = [];

function seeds(): string[] {
  return fs
    .readdirSync(DIR)
    .filter((f) => /^seed-e2e-.*\.ts$/.test(f))
    .sort();
}

/** Corpo de uma função, do `{` da assinatura até a chave que o fecha. */
function corpoDaFuncao(texto: string, inicioDaAssinatura: number): string {
  const abre = texto.indexOf("{", inicioDaAssinatura);
  if (abre === -1) return "";
  let profundidade = 0;
  for (let i = abre; i < texto.length; i++) {
    if (texto[i] === "{") profundidade++;
    else if (texto[i] === "}") {
      profundidade--;
      if (profundidade === 0) return texto.slice(abre, i + 1);
    }
  }
  return texto.slice(abre);
}

function concede(corpo: string): boolean {
  if (!/platform_admins/.test(corpo)) return false;
  if (/\.(insert|upsert)\s*\(/.test(corpo)) return true;
  return /\.update\s*\(\s*\{[^}]*revoked_at\s*:\s*null/s.test(corpo);
}

function funcoesQueConcedem(texto: string): string[] {
  const nomes: string[] = [];
  for (const assinatura of [
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/g,
  ]) {
    let m: RegExpExecArray | null;
    while ((m = assinatura.exec(texto)) !== null) {
      if (concede(corpoDaFuncao(texto, m.index))) nomes.push(m[1]!);
    }
  }
  return nomes;
}

function concedeAoAdminNoProprioCorpo(texto: string, apelidos: string[]): string[] {
  const achados: string[] = [];
  for (const assinatura of [
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/g,
  ]) {
    let m: RegExpExecArray | null;
    while ((m = assinatura.exec(texto)) !== null) {
      const corpo = corpoDaFuncao(texto, m.index);
      if (!concede(corpo)) continue;
      const tocaOAdmin =
        REFERENCIA_AO_ADMIN.test(corpo) ||
        apelidos.some((a) => new RegExp(`\\b${a}\\b`).test(corpo));
      if (tocaOAdmin) achados.push(m[1]!);
    }
  }
  return achados;
}

const REFERENCIA_AO_ADMIN = /\.users\.admin\b|\.users\s*\[\s*["']admin["']\s*\]/;

function apelidosDoAdmin(texto: string): string[] {
  const apelidos: string[] = [];
  const atribuicao = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*([^;\n]+)/g;
  let m: RegExpExecArray | null;
  while ((m = atribuicao.exec(texto)) !== null) {
    if (REFERENCIA_AO_ADMIN.test(m[2]!)) apelidos.push(m[1]!);
  }
  // `const { admin: dono } = creds.users` — medido como fuga: a regex acima
  // exige identificador logo depois do `const`, e `{` não casa.
  const desestrutura = /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*([^;\n]+)/g;
  while ((m = desestrutura.exec(texto)) !== null) {
    if (!/\.users\b|\bcreds\b/.test(m[2]!)) continue;
    for (const parte of m[1]!.split(",")) {
      const [chave, alias] = parte.split(":").map((x) => x.trim());
      if (chave === "admin") apelidos.push(alias || chave);
    }
  }
  return apelidos;
}

/** Argumentos de cada chamada a `nome(...)` — só o primeiro nível de parênteses. */
function argumentosDasChamadas(texto: string, nome: string): string[] {
  const chamada = new RegExp(`\\b${nome}\\s*\\(([^)]*)\\)`, "g");
  const args: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = chamada.exec(texto)) !== null) args.push(m[1]!);
  return args;
}

interface Achado {
  arquivo: string;
  funcao: string;
  argumento: string;
}

function promocoesDoAdminCompartilhado(arquivo: string): Achado[] {
  const texto = fs.readFileSync(path.join(DIR, arquivo), "utf8");
  const apelidos = apelidosDoAdmin(texto);
  const achados: Achado[] = [];
  for (const funcao of concedeAoAdminNoProprioCorpo(texto, apelidos)) {
    achados.push({ arquivo, funcao, argumento: "(no corpo da própria função)" });
  }
  for (const funcao of funcoesQueConcedem(texto)) {
    for (const argumento of argumentosDasChamadas(texto, funcao)) {
      const alcancaOAdmin =
        REFERENCIA_AO_ADMIN.test(argumento) ||
        apelidos.some((a) => new RegExp(`\\b${a}\\b`).test(argumento));
      if (alcancaOAdmin) achados.push({ arquivo, funcao, argumento: argumento.trim() });
    }
  }
  return achados;
}

describe("nenhum seed E2E promove o admin de tenant compartilhado", () => {
  it("a varredura acha seeds — glob quebrado devolveria verde sobre nada", () => {
    // Uma varredura vazia é indistinguível de "nenhum seed promove". Este caso
    // separa as duas leituras antes de qualquer conclusão.
    const achados = seeds();
    expect(achados.length, `nenhum scripts/seed-e2e-*.ts encontrado em ${DIR}`).toBeGreaterThan(0);
    expect(achados.length, `varredura degradada: só ${achados.length} seed(s)`).toBeGreaterThan(10);
  });

  it("o detector de concessão está vivo (controle positivo)", () => {
    const texto = fs.readFileSync(path.join(DIR, "seed-e2e-system-update.ts"), "utf8");
    expect(funcoesQueConcedem(texto)).toContain("ensurePlatformAdmin");
    // E a revogação NÃO pode ser lida como concessão, senão o arquivo corrigido
    // reprovaria e a única saída seria afrouxar o gate.
    expect(funcoesQueConcedem(texto)).not.toContain("revogarPlatformAdmin");
  });

  it("o rastreador de apelido está vivo (controle positivo)", () => {
    const exemplo = `const adminUser = creds.users.admin;\nconst outro = creds.users.dono;`;
    expect(apelidosDoAdmin(exemplo)).toEqual(["adminUser"]);
  });

  it("nenhum seed concede platform_admin ao admin compartilhado", () => {
    const achados = seeds()
      .filter((f) => !PERMITIDOS.includes(f))
      .flatMap(promocoesDoAdminCompartilhado);

    expect(
      achados,
      achados.length === 0
        ? ""
        : `Seed promovendo o admin COMPARTILHADO a dono do servidor:\n` +
          achados.map((a) => `  ${a.arquivo}: ${a.funcao}(${a.argumento})`).join("\n") +
          `\n\nUse o usuário dedicado \`creds.users.dono\` (scripts/seed-e2e-credentials.ts). ` +
          `Promover \`users.admin\` contamina as 10 specs que o usam como admin de TENANT — ` +
          `o banco do job \`e2e\` é compartilhado entre as duas partes e ninguém o reseta.`,
    ).toEqual([]);
  });

  it("a allowlist só encolhe — entrada morta não sobrevive", () => {
    expect(PERMITIDOS, "a allowlist deve estar vazia — se não está, diga por quê aqui").toEqual([]);
    const existentes = seeds();
    for (const permitido of PERMITIDOS) {
      expect(existentes, `${permitido} está na allowlist e não existe mais`).toContain(permitido);
    }
  });
});
