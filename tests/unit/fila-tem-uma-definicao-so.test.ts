import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { CONVERSATION_QUEUE_STATUSES } from "@/lib/schemas";

const RAIZ = join(__dirname, "..", "..");

function fonte(caminho: string): string {
  return readFileSync(join(RAIZ, caminho), "utf8");
}

/** Todo sítio que decide, no código de produção, quem está na fila. */
const SITIOS_DA_FILA = [
  "lib/routing/queue.ts",
  "app/api/v1/conversations/counts/route.ts",
  "components/inbox/InboxLayout.tsx",
  "lib/mcp/tools/conversations.ts",
] as const;

describe("a fila tem uma definição só", () => {
  it("a constante é o vocabulário de espera — nem terminal, nem com dono", () => {
    expect([...CONVERSATION_QUEUE_STATUSES]).toEqual(["open", "pending"]);
    // `claimed` tem dono e `ai_handling` é o automático cuidando: nenhum dos dois
    // é alguém esperando uma pessoa.
    for (const fora of ["claimed", "ai_handling", "closed", "archived", "resolved"]) {
      expect(CONVERSATION_QUEUE_STATUSES as readonly string[]).not.toContain(fora);
    }
  });

  it.each(SITIOS_DA_FILA)("%s consome comandosDaFila", (caminho) => {
    expect(fonte(caminho)).toContain("comandosDaFila");
  });

  it.each(SITIOS_DA_FILA)("%s não decide a fila por literal solto", (caminho) => {
    const src = fonte(caminho);
    const semComentarios = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    const suspeitos = [
      /\.eq\(\s*["']status["']\s*,\s*["']open["']\s*\)/,
      /status\s*===\s*["']open["']/,
      /\.in\(\s*["']status["']\s*,\s*\[\s*["']open["']\s*,\s*["']pending["']\s*\]/,
    ];
    for (const re of suspeitos) {
      expect(semComentarios, `${caminho}: predicado de fila fora da constante`).not.toMatch(re);
    }
  });

  it("o trigger de RODÍZIO concorda com a constante — outra pergunta, declarada", () => {
    const baseline = fonte("supabase/baseline.sql");
    const ancora = baseline.lastIndexOf("create trigger trg_conversation_routing_requested");
    expect(ancora, "trg_conversation_routing_requested não tem `create trigger` no baseline").toBeGreaterThan(-1);
    const gatilho = baseline.slice(ancora);
    const when = gatilho.slice(0, gatilho.indexOf("execute function"));

    const doTrigger = [...when.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(doTrigger).toEqual([...CONVERSATION_QUEUE_STATUSES].sort());
  });
});

describe("quem manda não se decide por `ai_handling`", () => {
  const ALLOWLIST: readonly string[] = [];

  const PADROES: Array<[nome: string, re: RegExp]> = [
    ["comparação direta", /status\s*===\s*["']ai_handling["']/],
    ["filtro no banco", /\.eq\(\s*["']status["']\s*,\s*["']ai_handling["']/],
    ["filtro em objeto", /status:\s*["']ai_handling["']/],
  ];

  function arquivosDeProducao(): string[] {
    const out: string[] = [];
    const anda = (dir: string) => {
      for (const e of readdirSync(join(RAIZ, dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== "node_modules") anda(rel);
        } else if (/\.tsx?$/.test(e.name) && !e.name.includes(".test.")) {
          out.push(rel);
        }
      }
    };
    for (const raiz of ["app", "components", "lib", "hooks", "workers"]) anda(raiz);
    return out;
  }

  it("nenhum arquivo de produção decide o comando por `ai_handling`", () => {
    const culpados: string[] = [];
    for (const caminho of arquivosDeProducao()) {
      if (ALLOWLIST.includes(caminho)) continue;
      // Comentários fora: eles EXPLICAM o defeito, e uma cerca que os lê acusa
      // justamente o texto que documenta o conserto.
      const src = fonte(caminho)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      for (const [nome, re] of PADROES) {
        if (re.test(src)) culpados.push(`${caminho} (${nome})`);
      }
    }
    expect(culpados, "quem manda voltou a ser decidido por status").toEqual([]);
  });

  it("o controle: a cerca ENXERGA o padrão que ela proíbe", () => {
    // Uma varredura que nasce com zero achados pode estar certa ou pode estar
    // cega, e as duas se leem igual. Este caso prova que ela morde.
    const falso = `const x = { status: "ai_handling" };`;
    expect(PADROES.some(([, re]) => re.test(falso))).toBe(true);
    expect(PADROES.some(([, re]) => re.test(`if (c.status === "ai_handling") {}`))).toBe(true);
    expect(arquivosDeProducao().length).toBeGreaterThan(200);
  });
});
