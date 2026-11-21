import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();

function paginasServerForaDeApp(): string[] {
  const achados: string[] = [];

  function varrer(dir: string): void {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules" || entrada.name.startsWith(".")) continue;
        // A árvore autenticada fica de fora — regra dela é outra (#1944).
        if (path.relative(RAIZ, completo).replace(/\\/g, "/") === "app/app") continue;
        varrer(completo);
      } else if (entrada.name === "page.tsx" || entrada.name === "layout.tsx") {
        achados.push(completo);
      }
    }
  }

  varrer(path.join(RAIZ, "app"));
  return achados.sort();
}

/** O resolvedor do banco é quem decide — banco acima, `.env` como piso. */
const RESOLVEDOR = "marcaDaSaida";

const PAGINAS = paginasServerForaDeApp();

function semComentarios(fonte: string): string {
  return fonte
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");
}

const codigo = (relativo: string) =>
  semComentarios(fs.readFileSync(path.join(RAIZ, relativo), "utf8"));

describe("o nome em texto das páginas públicas vem do BANCO", () => {
  it("a varredura acha as páginas de verdade — e as de /legal estão nelas", () => {
    const relativos = PAGINAS.map((p) => path.relative(RAIZ, p).replace(/\\/g, "/"));
    expect(relativos.length).toBeGreaterThan(50);
    expect(relativos).toContain("app/legal/layout.tsx");
    expect(relativos).toContain("app/legal/privacy/page.tsx");
    expect(relativos).toContain("app/legal/terms/page.tsx");
    expect(relativos).toContain("app/page.tsx");
    // A árvore autenticada não entra na regra (tem a própria, pelo contexto).
    expect(relativos.filter((r) => r.startsWith("app/app/"))).toEqual([]);
  });

  it("nenhuma delas escreve o nome da marca por `branding()` (só `.env`)", () => {
    const infratoras = PAGINAS.map((p) => path.relative(RAIZ, p).replace(/\\/g, "/")).filter(
      (relativo) => /\bbranding\(\)/.test(codigo(relativo)),
    );
    expect(
      infratoras,
      "página server fora de /app voltou a ler o nome de `branding()`, que só lê o\n" +
        ".env — a marca gravada pela tela não chega a ela. Use `marcaDaSaida(null)`\n" +
        "(lib/branding/saida): banco acima do .env e nunca lança.",
    ).toEqual([]);
  });

  it("as que resolvem a marca o fazem pelo resolvedor do banco, no sítio certo", () => {
    const comResolvedor = PAGINAS.filter((p) =>
      codigo(path.relative(RAIZ, p).replace(/\\/g, "/")).includes(RESOLVEDOR),
    ).map((p) => path.relative(RAIZ, p).replace(/\\/g, "/"));

    expect(comResolvedor.length).toBeGreaterThanOrEqual(7);
    expect(comResolvedor).toContain("app/legal/layout.tsx");
    expect(comResolvedor).toContain("app/page.tsx");

    for (const relativo of comResolvedor) {
      expect(
        codigo(relativo).includes(`import { ${RESOLVEDOR} } from "@/lib/branding/saida"`),
        `${relativo} deve importar ${RESOLVEDOR} de lib/branding/saida para o nome em texto`,
      ).toBe(true);
    }
  });

  it("o corpo de /legal (`sistema` de `lib/legal/operador.ts`) também vem do banco", () => {
    const fonte = codigo("lib/legal/operador.ts");
    expect(fonte).not.toMatch(/\bbranding\(\)/);
    expect(fonte).toContain(`import { ${RESOLVEDOR} } from "@/lib/branding/saida"`);
  });

  it("o onboarding (connect-nuvemshop), que é client, lê do CONTEXTO do banco", () => {
    const fonte = fs.readFileSync(
      path.join(RAIZ, "app/onboarding/connect-nuvemshop/_client.tsx"),
      "utf8",
    );
    expect(fonte).toContain("useMarcaDaInstalacao()");
    expect(semComentarios(fonte)).not.toContain("branding()");
  });

  it("🔴 o PDF de LGPD continua SEM marca — ele nomeia o controlador", () => {
    const fonte = codigo("lib/lgpd/pdf-renderer.tsx");
    expect(fonte).not.toMatch(/\bbranding\(\)/);
    expect(fonte).not.toContain(RESOLVEDOR);
  });
});
