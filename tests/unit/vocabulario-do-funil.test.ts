import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { NAV_DESTINATIONS } from "@/lib/navigation/registry";

const FORA = ["design"];

function telas(raiz: string): string[] {
  const saida: string[] = [];
  const andar = (dir: string) => {
    for (const nome of readdirSync(dir)) {
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) {
        if (nome === "node_modules" || nome === ".next" || FORA.includes(nome)) continue;
        andar(caminho);
      } else if (/\.tsx$/.test(nome) && !/\.test\.tsx$/.test(nome)) {
        saida.push(caminho);
      }
    }
  };
  andar(raiz);
  return saida;
}

const ARQUIVOS = [...telas("app"), ...telas("components")];

/** Palavras do sistema que não podem virar texto de tela. */
const PROIBIDAS = /\b(pipelines?|kanban)\b/i;

function textosVisiveis(src: string): string[] {
  const achados: string[] = [];

  for (const m of src.matchAll(/>([^<>{}\n][^<>{}]*)</g)) {
    const t = (m[1] ?? "").trim();
    if (/^[/*]|\*\//.test(t)) continue;
    if (t.length > 2) achados.push(t);
  }

  const props = /\b(headline|subcopy|placeholder|title|label|aria-label|description|alt)\s*=\s*"([^"]+)"/g;
  for (const m of src.matchAll(props)) achados.push(m[2] ?? "");

  return achados;
}

describe("o vocabulário do funil na interface", () => {
  it("nenhuma tela mostra 'pipeline' ou 'kanban' ao usuário", () => {
    const infratores: string[] = [];
    for (const f of ARQUIVOS) {
      const src = readFileSync(f, "utf8");
      for (const t of textosVisiveis(src)) {
        if (PROIBIDAS.test(t)) infratores.push(`${f} → ${t.slice(0, 80)}`);
      }
    }
    expect(
      infratores,
      "palavra do sistema em texto de tela — use 'funil', 'etapa' ou 'quadro'",
    ).toEqual([]);
  });

  it("nenhum item de menu se chama 'Kanban' ou 'Pipelines'", () => {
    const ruins = NAV_DESTINATIONS.filter((d) => PROIBIDAS.test(d.label));
    expect(ruins.map((d) => d.label)).toEqual([]);
  });

  it("nenhuma descrição do registro usa palavra do sistema", () => {
    // As descrições alimentam o menu, a busca ⌘K, o hub E o tour do fim do
    // onboarding — quatro superfícies de uma vez.
    const ruins = NAV_DESTINATIONS.filter((d) => PROIBIDAS.test(d.description));
    expect(ruins.map((d) => `${d.label}: ${d.description}`)).toEqual([]);
  });

  it("os dois destinos de funil têm nomes DIFERENTES", () => {
    // Eles listavam as mesmas linhas de `crm_pipelines`, lado a lado no grupo
    // CRM, e um deles se chamava "Kanban" — que não é o que a tela mostra.
    const lista = NAV_DESTINATIONS.find((d) => d.href === "/app/kanban");
    const etapas = NAV_DESTINATIONS.find((d) => d.href === "/app/settings/tenant/pipelines");
    expect(lista?.label).toBeTruthy();
    expect(etapas?.label).toBeTruthy();
    expect(lista?.label).not.toBe(etapas?.label);
  });

  it("dois itens do mesmo grupo nunca compartilham rótulo", () => {
    const porGrupo = new Map<string, string[]>();
    for (const d of NAV_DESTINATIONS.filter((x) => x.sidebar)) {
      porGrupo.set(d.group, [...(porGrupo.get(d.group) ?? []), d.label]);
    }
    for (const [grupo, labels] of porGrupo) {
      const dups = labels.filter((l, i) => labels.indexOf(l) !== i);
      expect(dups, `rótulo repetido no grupo ${grupo}`).toEqual([]);
    }
  });
});
