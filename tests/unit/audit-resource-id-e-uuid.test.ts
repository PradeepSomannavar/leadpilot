import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

const EXCEPTIONS: Record<string, string> = {
  "pid": "parâmetro de rota /proposals/[pid] — é o uuid da proposta, o nome curto vem do path",
  "vid": "parâmetro de rota /versions/[vid] — uuid da versão",
  "String(lead.id)": "uuid do lead, convertido porque a origem é jsonb do webhook",
  "string | null | undefined":
    "falso positivo do parser: é uma ANOTAÇÃO DE TIPO num componente, não uma chamada de audit",
  "string;":
    "falso positivo do parser: é a ANOTAÇÃO DE TIPO de `resourceId` na interface " +
    "`DepsDeGrupos.audit` (lib/groups/servico.ts:77), não uma chamada. As DUAS chamadas " +
    "reais — `ligarGrupo` e `desligarGrupo`, esta última inclusive quando o desligamento " +
    "do filtro falha depois da escrita — passam `resourceId: row.id`, o uuid da linha de " +
    "`channel_session_groups`, que já satisfaz a régua (`row.id` termina em `id`).",
};

function filesOfCode(base: string): string[] {
  const achados: string[] = [];
  const runs = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!/node_modules|\.next|\.git/.test(p)) runs(p);
      } else if (/\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)) {
        achados.push(p);
      }
    }
  };
  runs(path.join(ROOT, base));
  return achados;
}

function seemsId(expr: string): boolean {
  const v = expr
    .trim()
    .replace(/\s*\?\?\s*null$/, "")
    .replace(/\s+as\s+[\w<>[\]|\s{}?:;]+$/, "")
    .trim();
  if (v === "null") return true;
  return /(Id|_id|\bid)$/.test(v);
}

const calls: Array<{ arquivo: string; valor: string }> = [];
for (const base of ["lib", "app"]) {
  for (const file of filesOfCode(base)) {
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/resourceId:\s*([^,\n]+)/g)) {
      calls.push({ arquivo: path.relative(ROOT, file), valor: m[1]!.trim() });
    }
  }
}

describe("audit resourceId is always a uuid (or null)", () => {
  it("scan is alive — positive control", () => {


    expect(calls.length, "nenhuma chamada de audit encontrada — o padrão mudou?").toBeGreaterThan(100);
  });

  it("no natural key goes to the uuid column", () => {
    const out = calls
      .filter((c) => !seemsId(c.valor))
      .filter((c) => EXCEPTIONS[c.valor] === undefined)
      .map((c) => `${c.arquivo} -> resourceId: ${c.valor}`);

    expect(
      out,
      "`api_audit_log.resource_id` é uuid. Um valor que não é id faz o INSERT do " +
        "audit estourar, e como audit é fire-and-forget a mutação segue e a trilha " +
        "perde a linha — sem sintoma em tela nenhuma. Use o uuid da linha, `null` " +
        "(com o identificador natural no metadata), ou declare a exceção em " +
        "EXCECOES com o motivo.\n",
    ).toEqual([]);
  });

  it("every declared exception has a written reason and is still used", () => {
    for (const [expr, reason] of Object.entries(EXCEPTIONS)) {
      expect(reason.trim().length, `a exceção \`${expr}\` não diz por quê`).toBeGreaterThan(20);


      expect(
        calls.some((c) => c.valor === expr),
        `a exceção \`${expr}\` não corresponde a nenhuma chamada — remova-a`,
      ).toBe(true);
      expect(
        seemsId(expr),
        `a exceção \`${expr}\` não é mais necessária — a régua já a aceita. Remova-a.`,
      ).toBe(false);
    }
  });
});
