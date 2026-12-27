import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const DIR = path.join(process.cwd(), "scripts");

const ALLOWED: readonly string[] = [];

function seeds(): string[] {
  return fs
    .readdirSync(DIR)
    .filter((f) => /^seed-e2e-.*\.ts$/.test(f))
    .sort();
}


function bodyOfFunction(text: string, startOfSignature: number): string {
  const opens = text.indexOf("{", startOfSignature);
  if (opens === -1) return "";
  let depth = 0;
  for (let i = opens; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") {
      depth--;
      if (depth === 0) return text.slice(opens, i + 1);
    }
  }
  return text.slice(opens);
}

function grants(body: string): boolean {
  if (!/platform_admins/.test(body)) return false;
  if (/\.(insert|upsert)\s*\(/.test(body)) return true;
  return /\.update\s*\(\s*\{[^}]*revoked_at\s*:\s*null/s.test(body);
}

function functionsThatConcedem(text: string): string[] {
  const names: string[] = [];
  for (const signature of [
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/g,
  ]) {
    let m: RegExpExecArray | null;
    while ((m = signature.exec(text)) !== null) {
      if (grants(bodyOfFunction(text, m.index))) names.push(m[1]!);
    }
  }
  return names;
}

function grantsToAdminInOwnBody(text: string, nicknames: string[]): string[] {
  const achados: string[] = [];
  for (const signature of [
    /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/g,
  ]) {
    let m: RegExpExecArray | null;
    while ((m = signature.exec(text)) !== null) {
      const body = bodyOfFunction(text, m.index);
      if (!grants(body)) continue;
      const touchesAdmin =
        REFERENCIA_TO_ADMIN.test(body) ||
        nicknames.some((a) => new RegExp(`\\b${a}\\b`).test(body));
      if (touchesAdmin) achados.push(m[1]!);
    }
  }
  return achados;
}

const REFERENCIA_TO_ADMIN = /\.users\.admin\b|\.users\s*\[\s*["']admin["']\s*\]/;

function nicknamesAdmin(text: string): string[] {
  const nicknames: string[] = [];
  const assignment = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*([^;\n]+)/g;
  let m: RegExpExecArray | null;
  while ((m = assignment.exec(text)) !== null) {
    if (REFERENCIA_TO_ADMIN.test(m[2]!)) nicknames.push(m[1]!);
  }


  const desestrutura = /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*([^;\n]+)/g;
  while ((m = desestrutura.exec(text)) !== null) {
    if (!/\.users\b|\bcreds\b/.test(m[2]!)) continue;
    for (const part of m[1]!.split(",")) {
      const [key, alias] = part.split(":").map((x) => x.trim());
      if (key === "admin") nicknames.push(alias || key);
    }
  }
  return nicknames;
}


function argumentsOfCalls(text: string, name: string): string[] {
  const call = new RegExp(`\\b${name}\\s*\\(([^)]*)\\)`, "g");
  const args: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = call.exec(text)) !== null) args.push(m[1]!);
  return args;
}

interface Find {
  arquivo: string;
  funcao: string;
  argumento: string;
}

function promotionsAdminShared(file: string): Find[] {
  const text = fs.readFileSync(path.join(DIR, file), "utf8");
  const nicknames = nicknamesAdmin(text);
  const achados: Find[] = [];
  for (const functionValue of grantsToAdminInOwnBody(text, nicknames)) {
    achados.push({ arquivo: file, funcao: functionValue, argumento: "(no corpo da própria função)" });
  }
  for (const functionValue of functionsThatConcedem(text)) {
    for (const argument of argumentsOfCalls(text, functionValue)) {
      const reachesAdmin =
        REFERENCIA_TO_ADMIN.test(argument) ||
        nicknames.some((a) => new RegExp(`\\b${a}\\b`).test(argument));
      if (reachesAdmin) achados.push({ arquivo: file, funcao: functionValue, argumento: argument.trim() });
    }
  }
  return achados;
}

describe("no E2E seed promote shared tenant admin", () => {
  it("scan finds seeds — broken glob would return green over nothing", () => {


    const achados = seeds();
    expect(achados.length, `nenhum scripts/seed-e2e-*.ts encontrado em ${DIR}`).toBeGreaterThan(0);
    expect(achados.length, `varredura degradada: só ${achados.length} seed(s)`).toBeGreaterThan(10);
  });

  it("the grant detector is alive (positive control)", () => {
    const text = fs.readFileSync(path.join(DIR, "seed-e2e-system-update.ts"), "utf8");
    expect(functionsThatConcedem(text)).toContain("ensurePlatformAdmin");


    expect(functionsThatConcedem(text)).not.toContain("revogarPlatformAdmin");
  });

  it("nickname tracker is alive (positive control)", () => {
    const exemplo = `const adminUser = creds.users.admin;\nconst outro = creds.users.dono;`;
    expect(nicknamesAdmin(exemplo)).toEqual(["adminUser"]);
  });

  it("no seed grants platform_admin to shared admin", () => {
    const achados = seeds()
      .filter((f) => !ALLOWED.includes(f))
      .flatMap(promotionsAdminShared);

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

  it("the allowlist only shrinks — dead entry does not survive", () => {
    expect(ALLOWED, "a allowlist deve estar vazia — se não está, diga por quê aqui").toEqual([]);
    const existing = seeds();
    for (const allowed of ALLOWED) {
      expect(existing, `${allowed} está na allowlist e não existe mais`).toContain(allowed);
    }
  });
});
