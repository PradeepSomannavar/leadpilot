import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const release = readFileSync(join(RAIZ, ".github/workflows/release.yml"), "utf8");
const doutrina = readFileSync(join(RAIZ, "docs/doctrine/versionamento.md"), "utf8");
const changelog = readFileSync(join(RAIZ, "CHANGELOG.md"), "utf8");

const PASSO_IMAGENS = "- name: As três imagens existem nesta versão?";
const PASSO_LP = "- name: A versão aparece na página de changelog da LP?";

/** O bloco de um passo, do `- name:` até o próximo passo ou o fim do job. */
function passo(nome: string): string {
  const i = release.indexOf(nome);
  if (i === -1) return "";
  const resto = release.slice(i + nome.length);
  const fim = resto.search(/\n {6}- (name|uses):/);
  return nome + (fim === -1 ? resto : resto.slice(0, fim));
}

function rodarPassoLp(respostas: Record<string, { status: string; html?: string }>) {
  const bloco = passo(PASSO_LP);
  const iRun = bloco.indexOf("run: |");
  expect(iRun, "o passo da LP não tem bloco run").toBeGreaterThan(-1);
  const corpo: string[] = [];
  for (const l of bloco.slice(iRun + "run: |".length).split("\n").slice(1)) {
    if (l.trim() !== "" && !l.startsWith("          ")) break;
    corpo.push(l.slice(10));
  }
  const falsos = [
    "curl() {",
    '  local url="" corpo="-" formato="" falha_http="" status=404 html=""',
    "  while [ $# -gt 0 ]; do",
    '    case "$1" in',
    '      -o) corpo="$2"; shift ;;',
    '      -w) formato="$2"; shift ;;',
    "      --max-time) shift ;;",
    "      -*f*) falha_http=1 ;;",
    "      -*) ;;",
    '      *) url="$1" ;;',
    "    esac",
    "    shift",
    "  done",
    '  local pasta="$CENARIO${url#"$LP"}"',
    '  if [ -f "$pasta/status" ]; then read -r status < "$pasta/status"; fi',
    '  if [ "$status" = 000 ]; then if [ -n "$formato" ]; then printf 000; fi; return 7; fi',
    '  if [ -n "$falha_http" ] && [ "$status" -ge 400 ]; then return 22; fi',
    '  if [ -f "$pasta/html" ]; then IFS= read -r html < "$pasta/html"; fi',
    '  if [ "$corpo" = "-" ]; then printf "%s\\n" "$html"; else printf "%s\\n" "$html" > "$corpo"; fi',
    '  if [ -n "$formato" ]; then printf "%s" "$status"; fi',
    "}",
    "sleep() { :; }",
  ].join("\n");

  const cenario = mkdtempSync(join(tmpdir(), "passo-lp-"));
  try {
    // O cenário espelha a URL em diretórios: `/en/changelog` → `<cenario>/en/changelog/{status,html}`.
    for (const [caminho, r] of Object.entries(respostas)) {
      const pasta = join(cenario, caminho);
      mkdirSync(pasta, { recursive: true });
      writeFileSync(join(pasta, "status"), `${r.status}\n`);
      if (r.html !== undefined) writeFileSync(join(pasta, "html"), `${r.html}\n`);
    }
    const env = { ...process.env, LP, VERSAO, CENARIO: cenario };
    try {
      const saida = execFileSync("bash", ["-c", `${falsos}\n${corpo.join("\n")}`], {
        encoding: "utf8",
        env,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { exit: 0, saida };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { exit: e.status ?? -1, saida: `${e.stdout ?? ""}${e.stderr ?? ""}` };
    }
  } finally {
    rmSync(cenario, { recursive: true, force: true });
  }
}

const LP = "http://127.0.0.1:9";
const VERSAO = "1.2.3";
const lista = (p: string, versao: string) => `<ul><li><a href="${p}/${versao}">v${versao}</a></li></ul>`;

/** A linha de erro que nomeia `url` (a página, não a da versão) junto com `codigo`. */
function nomeia(saida: string, url: string, codigo: string): boolean {
  return saida
    .split("\n")
    .some((l) => l.startsWith("::error::") && new RegExp(`${url.replaceAll(".", "\\.")}(\\s|$)`).test(l) && new RegExp(`\\b${codigo}\\b`).test(l));
}

describe("a release chega à página de changelog da LP", () => {
  it("o passo existe no job cortar-tag, depois da conferência das imagens", () => {
    const iJob = release.indexOf("\n  cortar-tag:");
    const iImagens = release.indexOf(PASSO_IMAGENS);
    const iLp = release.indexOf(PASSO_LP);
    expect(iJob, "o job cortar-tag sumiu").toBeGreaterThan(-1);
    expect(iLp, "o passo que confere a LP sumiu do release.yml").toBeGreaterThan(iJob);
    // Antes das imagens, a LP poderia listar uma versão que o parque ainda não consegue instalar.
    expect(iLp).toBeGreaterThan(iImagens);
  });

  it("roda só num corte de release, e só no repositório oficial", () => {
    const bloco = passo(PASSO_LP);
    const condicao = /\n\s+if: (.+)/.exec(bloco)?.[1] ?? "";
    expect(condicao).toContain("steps.pendente.outputs.cortar == 'sim'");
    expect(condicao).toContain("github.repository == 'melgarafael/DeskcommCRM'");
    // `always()` rodaria depois de uma falha nas imagens e mascararia a causa.
    expect(condicao).not.toContain("always()");
  });

  it("confere os três idiomas e reprova — não só avisa", () => {
    const bloco = passo(PASSO_LP);
    for (const p of ["/changelog", "/en/changelog", "/es/changelog"]) expect(bloco).toContain(p);
    expect(bloco).toContain("https://www.deskcomm.com.br");
    const ramos = [...bloco.matchAll(/\n(\s+)if \[[^\n]*\]; then\n([\s\S]*?)\n\1fi\b/g)].map((m) => m[2] ?? "");
    const ramosDeErro = ramos.filter((r) => r.includes("::error::"));
    expect(ramosDeErro.length, "o passo deixou de ter os três ramos de erro").toBe(3);
    // E o ramo da vitrine precisa dizer que a ENTREGA aconteceu: sem essa frase, o log continua
    // induzindo a conclusão errada mesmo com o ramo certo no lugar.
    const ramoDaVitrine = ramosDeErro.find((r) => r.includes("VITRINE"));
    expect(ramoDaVitrine, "o ramo da vitrine fora do ar sumiu").toBeTruthy();
    expect(ramoDaVitrine ?? "").toMatch(/redispare/i);
    for (const r of ramosDeErro) expect(r, "ramo de erro que não reprova o job").toMatch(/\n\s+exit 1(\n|$)/);
    expect(bloco).not.toContain("continue-on-error");
    // A sonda procura o LINK da versão: o número solto casa "1.2.1" dentro de "1.2.10".
    expect(bloco).toContain('href=\\"${p}/${VERSAO}\\"');
    const sonda = bloco.split("\n").filter((l) => l.includes('href=\\"${p}/${VERSAO}\\"'));
    expect(sonda, "a sonda do link deixou de ser uma linha só").toHaveLength(1);
    const SONDAS_SEM_PIPELINE = [
      /^if \[\[ "\$html" == \*"href=\\"\$\{p\}\/\$\{VERSAO\}\\""\* \]\]; then$/,
      /^if grep -qF "href=\\"\$\{p\}\/\$\{VERSAO\}\\"" <<< ?"\$html"; then$/,
    ];
    expect(
      SONDAS_SEM_PIPELINE.some((forma) => forma.test(sonda[0]?.trim() ?? "")),
      `a sonda virou uma forma que este teste não reconhece como segura:\n  ${sonda[0]?.trim()}`,
    ).toBe(true);
    const codigo = bloco
      .split("\n")
      .filter((l) => !l.trim().startsWith("#"))
      .join("\n");
    expect(codigo, "a sonda voltou a passar o HTML por pipeline").not.toMatch(/(^|[^|])\|\s*grep\b/m);
  });

  it("quando a LP não lista a versão, o erro nomeia o status de cada página que faltou", () => {

    // Controle: com a versão nas três páginas o passo sai 0. Sem isto, um curl falso quebrado
    // reprovaria os casos abaixo pelo motivo errado.
    const presente = rodarPassoLp({
      "/changelog": { status: "200", html: lista("/changelog", VERSAO) },
      "/en/changelog": { status: "200", html: lista("/en/changelog", VERSAO) },
      "/es/changelog": { status: "200", html: lista("/es/changelog", VERSAO) },
      [`/changelog/${VERSAO}`]: { status: "200" },
      [`/en/changelog/${VERSAO}`]: { status: "200" },
      [`/es/changelog/${VERSAO}`]: { status: "200" },
    });
    expect(presente.exit, `com a versão listada o passo devia sair 0:\n${presente.saida}`).toBe(0);

    // pt-BR lista; en não existe; es existe e ainda não lista.
    const misto = rodarPassoLp({
      "/changelog": { status: "200", html: lista("/changelog", VERSAO) },
      "/es/changelog": { status: "200", html: lista("/es/changelog", "1.2.2") },
    });
    expect(misto.exit, misto.saida).toBe(1);
    expect(nomeia(misto.saida, `${LP}/en/changelog`, "404"), `o erro não nomeia o 404 de /en/changelog:\n${misto.saida}`).toBe(true);
    expect(nomeia(misto.saida, `${LP}/es/changelog`, "200"), `o erro não nomeia o 200 de /es/changelog:\n${misto.saida}`).toBe(true);
    // A página que listou não faltou, e não entra no diagnóstico.
    expect(nomeia(misto.saida, `${LP}/changelog`, "200"), `o erro nomeia uma página que não faltou:\n${misto.saida}`).toBe(false);

    // Site fora do ar: o curl do diagnóstico sai com 7, e mesmo assim cada página é nomeada e o
    // passo reprova com 1 — não morre no `set -e` antes de dizer por quê.
    const foraDoAr = rodarPassoLp({
      "/changelog": { status: "000" },
      "/en/changelog": { status: "000" },
      "/es/changelog": { status: "000" },
    });
    expect(foraDoAr.exit, foraDoAr.saida).toBe(1);
    for (const p of ["/changelog", "/en/changelog", "/es/changelog"]) {
      expect(nomeia(foraDoAr.saida, `${LP}${p}`, "000"), `o erro não nomeia o 000 de ${p}:\n${foraDoAr.saida}`).toBe(true);
    }
  });

  it("a doutrina de versionamento declara a vitrine", () => {
    expect(doutrina).toMatch(/^## A vitrine/m);
    expect(doutrina).toContain("deskcomm.com.br/changelog");
    expect(doutrina).toContain("A versão aparece na página de changelog da LP?");
  });

  it("toda seção do CHANGELOG segue o cabeçalho que a LP sabe ler", () => {
    // A mesma expressão de deskcomm-site/lib/changelog.ts (CABECALHO_VERSAO).
    const CABECALHO_VERSAO = /^## \[(\d+\.\d+\.\d+)\]\s*[—–-]\s*(\d{4}-\d{2}-\d{2})\s*$/;
    const cabecalhos = changelog.split("\n").filter((l) => l.startsWith("## "));
    const fora = cabecalhos.filter((l) => !CABECALHO_VERSAO.test(l) && l.trim() !== "## [Não lançado]");
    expect(fora, "seção que a página de changelog da LP não reconheceria").toEqual([]);
    expect(cabecalhos.filter((l) => CABECALHO_VERSAO.test(l)).length).toBeGreaterThan(0);
  });
});
