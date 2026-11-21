import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const WORKFLOW = path.join(RAIZ, ".github", "workflows", "e2e.yml");
const DIR_SPECS = path.join(RAIZ, "tests", "e2e");

function listaDoWorkflow(yml: string, chave: string): string[] {
  const re = new RegExp(`^\\s*${chave}:\\s*>-\\s*\\n((?:\\s{8,}\\S.*\\n)+)`, "m");
  const m = re.exec(yml);
  if (m === null) return [];
  return m[1]!
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.endsWith(".spec.ts"));
}

const yml = readFileSync(WORKFLOW, "utf8");
// As partes são DESCOBERTAS no workflow, não enumeradas aqui: a lista à mão
// envelheceu a cada parte nova (a 5 ficou fora da checagem de fantasmas).
const chavesDasPartes = [...yml.matchAll(/^ {6}(SPECS_PARTE_\d+):/gm)].map((m) => m[1]!);
const partes = new Map(chavesDasPartes.map((k) => [k, listaDoWorkflow(yml, k)]));
const todasAsPartes = [...partes.values()].flat();
const parte4 = partes.get("SPECS_PARTE_4") ?? [];
const foraDoCi = listaDoWorkflow(yml, "FORA_DO_CI");
const noDisco = readdirSync(DIR_SPECS)
  .filter((f) => f.endsWith(".spec.ts"))
  .sort();

describe("cobertura do e2e no CI", () => {
  it("o parser está vivo — controle positivo antes de qualquer conclusão", () => {
    expect(noDisco.length, "nenhuma spec no disco — o diretório mudou de lugar?").toBeGreaterThan(
      30,
    );
    expect(chavesDasPartes.length, "nenhuma SPECS_PARTE_N no workflow — o parser mudou?").toBeGreaterThan(1);
    for (const [chave, lista] of partes)
      expect(lista.length, `${chave} não foi lida do workflow`).toBeGreaterThan(0);
    expect(todasAsPartes.length, "as listas vieram curtas demais — parser pela metade?").toBeGreaterThan(30);
    expect(foraDoCi.length, "FORA_DO_CI não foi lida do workflow").toBeGreaterThan(0);
  });

  it("a parte 4 só aceita spec de instalação fresca (lista fechada)", () => {
    const PERMITIDAS = ["vps-fresh-onboarding.spec.ts"];
    expect(
      parte4.filter((f) => !PERMITIDAS.includes(f)),
      "spec que não é de instalação fresca entrou em SPECS_PARTE_4. O ambiente dela não " +
        "semeia credenciais nem fixtures, e qualquer dado criado ali quebra a premissa que a " +
        "`vps-fresh-onboarding` prova. Ponha numa SPECS_PARTE_N comum. Se a spec nova for MESMO " +
        "de instalação fresca, acrescente-a a PERMITIDAS aqui, com a razão escrita.\n",
    ).toEqual([]);
    // Controle positivo: a lista não pode estar vazia por engano de parser —
    // vazia, a asserção acima passaria sem vigiar nada.
    expect(parte4.length, "SPECS_PARTE_4 veio vazia — parser morto").toBeGreaterThan(0);
  });

  it("toda lista declarada é invocada pela matrix (e vice-versa)", () => {
    const m = /^\s*parte:\s*\[([^\]]+)\]/m.exec(yml);
    expect(m, "não achei a matrix `parte:` no workflow — o parser envelheceu").not.toBeNull();
    const naMatrix = m![1]!
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .sort();
    const declaradas = [...yml.matchAll(/^\s*SPECS_PARTE_(\d+):/gm)].map((x) => x[1]!).sort();
    expect(declaradas.length, "nenhuma SPECS_PARTE_N lida — parser morto").toBeGreaterThan(1);
    expect(
      naMatrix,
      "a matrix e as listas discordam: parte declarada que ninguém roda esconde specs; " +
        "parte na matrix sem lista faz o job morrer com `lista vazia`.",
    ).toEqual(declaradas);
  });

  it("o ambiente da prova causal acompanha a spec causal (rebalanceamento não os separa)", () => {
    const SPEC = "meta-lead-submitted-causal.spec.ts";
    const onde = [...partes].filter(([, lista]) => lista.includes(SPEC)).map(([k]) => k);
    expect(onde, `${SPEC} tem de estar em exatamente uma SPECS_PARTE_N`).toHaveLength(1);
    const n = onde[0]!.replace("SPECS_PARTE_", "");
    const passos = yml.split(/\n {6}- /);
    for (const nome of [
      "Isolar Graph e assinatura WAHA da parte causal",
      "Semear funil de nascimento para a prova causal",
    ]) {
      const passo = passos.filter((p) => p.includes(`name: ${nome}`));
      expect(passo, `passo "${nome}" sumiu do workflow — o parser envelheceu?`).toHaveLength(1);
      expect(passo[0], `passo "${nome}" não roda na parte da ${SPEC} (${n})`).toMatch(
        new RegExp(`if: matrix\\.parte == ${n}\\s*\\n`),
      );
    }
  });

  it("as listas do workflow só contêm NOMES DE SPEC — palavra solta vira filtro no runner", () => {
    const cru = (chave: string): string[] => {
      const re = new RegExp(`^\\s*${chave}:\\s*>-\\s*\\n((?:\\s{8,}\\S.*\\n)+)`, "m");
      const m = re.exec(yml);
      return m === null ? [] : m[1]!.split(/\s+/).map((t) => t.trim()).filter(Boolean);
    };
    for (const chave of chavesDasPartes) {
      const tokens = cru(chave);
      expect(tokens.length, `${chave} não foi lida do workflow`).toBeGreaterThan(0);
      const intrusos = tokens.filter((t) => !t.endsWith(".spec.ts"));
      expect(
        intrusos,
        `${chave} tem palavra que não é spec: o runner receberia isso como FILTRO. Comentário vai ACIMA da chave, nunca dentro do bloco.`,
      ).toEqual([]);
    }
  });

  it("toda spec do disco está em exatamente uma lista", () => {
    const declaradas = [...todasAsPartes, ...foraDoCi];
    const semLista = noDisco.filter((f) => !declaradas.includes(f));
    expect(
      semLista,
      "Spec no disco que não roda no CI nem está declarada como fora. Ponha em " +
        "uma SPECS_PARTE_N comum (se rodar sem WAHA/Redis/Resend), em SPECS_PARTE_4 (com " +
        "os serviços do job) ou em FORA_DO_CI com o " +
        "motivo escrito. Cobertura parcial silenciosa se lê como cobertura total.\n",
    ).toEqual([]);

    // Duas listas não podem reivindicar a mesma spec: rodar duas vezes dobra
    // login num job que já vive perto do teto por IP.
    const duplicadas = declaradas.filter((f, i) => declaradas.indexOf(f) !== i);
    expect(duplicadas, "spec declarada em mais de uma lista").toEqual([]);
  });

  it("nenhuma lista nomeia spec que não existe mais", () => {
    const fantasmas = [...todasAsPartes, ...foraDoCi].filter(
      (f) => !noDisco.includes(f),
    );
    expect(fantasmas, "lista do CI aponta para spec inexistente — renomeada ou apagada").toEqual(
      [],
    );
  });

  it("as listas são de fato passadas ao Playwright", () => {
    const partesDeclaradas = [...yml.matchAll(/^ {6}(SPECS_PARTE_\d+):/gm)].map((m) => m[1]!);
    expect(
      partesDeclaradas.length,
      "nenhuma SPECS_PARTE_N no workflow — o parser mudou?",
    ).toBeGreaterThan(1);
    for (const parte of partesDeclaradas)
      expect(yml, `${parte} não alimenta a variável que roda`).toMatch(
        new RegExp(`LISTA="\\$${parte}"`),
      );
    expect(yml, "a lista escolhida não é passada ao Playwright").toMatch(
      /playwright test --workers=1 \$LISTA/,
    );
    const somaDoSummary = /RODOU=\$\(\s*\{([^}]*)\}/.exec(yml)?.[1] ?? "";
    expect(somaDoSummary, "não achei a soma `RODOU=$( { ... }` no workflow").not.toBe("");
    for (const parte of partesDeclaradas)
      expect(
        somaDoSummary,
        `${parte} não entra na contagem de cobertura do job agregador — o summary vai acusar ` +
          "divergência entre listas e disco, ou pior, deixar de acusar uma spec que não roda",
      ).toContain(parte);

    // E FORA_DO_CI nunca é passada a um run — ela existe para NÃO rodar.
    expect(yml).not.toMatch(/playwright test[^\n]*\$FORA_DO_CI/);
    expect(yml).not.toMatch(/LISTA="\$FORA_DO_CI"/);
  });
});
