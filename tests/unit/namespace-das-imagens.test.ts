import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  corridaInternaDeFork,
  DONO_DESTE_REPO,
  donoConfiavelDoRunner,
  donoDo,
  NAMESPACE_DESTE_REPO,
} from "./_identidade-deste-repo";

const RAIZ = process.cwd();

const COMUM = fs.readFileSync(path.join(RAIZ, "hostgator-setup-kit/_common.sh"), "utf8");
const COMPOSE = fs.readFileSync(path.join(RAIZ, "docker-compose.prod.yml"), "utf8");
const PUBLICA = fs.readFileSync(path.join(RAIZ, ".github/workflows/publish-image.yml"), "utf8");
const ENV_EXEMPLO = fs.readFileSync(path.join(RAIZ, ".env.hostgator.example"), "utf8");





const RECADO_AO_FORK =
  "Publicando as próprias imagens? Troque o namespace em três lugares, e só neles: " +
  "IMG_NS em hostgator-setup-kit/_common.sh, o default das três linhas `image:` de " +
  "docker-compose.prod.yml, e as três *_IMAGE de .env.hostgator.example. Depois " +
  "atualize NAMESPACE_DESTE_REPO neste arquivo, e a URL do repositório em " +
  "install.sh, comecar.sh, _common.sh e nos três Dockerfiles (os casos abaixo " +
  "prendem os seis). Todo o resto deriva de IMG_NS. Se você está lendo isto no CI " +
  "do seu próprio fork, houve engano nosso: lá este caso não cobra nada.";

function imgNs(): string {
  const m = COMUM.match(/^IMG_NS="([^"]+)"$/m);
  if (!m?.[1]) throw new Error("não achei a linha IMG_NS= em hostgator-setup-kit/_common.sh");
  return m[1];
}

/** Os três repositórios de imagem, na ordem em que `_common.sh` os declara. */
function reposDoKit(): string[] {
  return ["IMG_APP", "IMG_WORKER", "IMG_SCHEDULER", "IMG_VOICE_AGENT"].map((chave) => {
    const m = COMUM.match(new RegExp(`^${chave}="\\$\\{IMG_NS\\}/([^"]+)"$`, "m"));
    if (!m?.[1]) {
      throw new Error(
        `${chave} não é mais derivada de \${IMG_NS} em _common.sh. ` +
          "Se ela passou a repetir o namespace, a fonte única deixou de existir.",
      );
    }
    return m[1];
  });
}

describe("o namespace das imagens tem uma âncora, e uma só", () => {
  it("IMG_NS é o valor literal que este repositório publica", (ctx) => {
    ctx.skip(
      corridaInternaDeFork(),
      `corrida interna do fork de ${process.env.GITHUB_REPOSITORY_OWNER}: ` +
        "o namespace das imagens é dele, não nosso",
    );
    expect(imgNs(), RECADO_AO_FORK).toBe(NAMESPACE_DESTE_REPO);
  });

  it("IMG_NS tem a forma <registry>/<dono> — a única que o GHCR publica", () => {
    expect(imgNs().split("/")).toHaveLength(2);
  });
});

describe("o default do compose diz o mesmo que o kit", () => {
  const CHAVES = ["APP_IMAGE", "WORKER_IMAGE", "SCHEDULER_IMAGE"] as const;

  CHAVES.forEach((chave, i) => {
    it(`o default de ${chave} usa o namespace de IMG_NS`, () => {
      const m = COMPOSE.match(new RegExp(`^\\s*image: \\$\\{${chave}:-([^}]+)\\}`, "m"));
      expect(m, `não achei a linha \`image: \${${chave}:-…}\` em docker-compose.prod.yml`)
        .not.toBeNull();
      expect(m![1]).toBe(`${imgNs()}/${reposDoKit()[i]}:stable`);
    });

    it(`o piso de ${chave} no .env de exemplo usa o namespace de IMG_NS`, () => {
      const m = ENV_EXEMPLO.match(new RegExp(`^${chave}=(\\S+)`, "m"));
      expect(m, `não achei \`${chave}=\` em .env.hostgator.example`).not.toBeNull();
      expect(m![1]).toBe(`${imgNs()}/${reposDoKit()[i]}:stable`);
    });
  });
});

describe("o kit aponta para o que o CI realmente publica", () => {
  it("os defaults de código e os labels de origem apontam para este repositório", () => {
    const repo = `https://github.com/${DONO_DESTE_REPO}/DeskcommCRM`;
    for (const script of ["install.sh", "comecar.sh"]) {
      const texto = fs.readFileSync(path.join(RAIZ, "hostgator-setup-kit", script), "utf8");
      expect(texto).toContain(`REPO_URL="\${REPO_URL:-${repo}.git}"`);
    }
    expect(COMUM).toContain(`local url="\${1:-${repo}.git}" ref`);
    for (const dockerfile of ["Dockerfile", "Dockerfile.worker", "Dockerfile.scheduler"]) {
      expect(fs.readFileSync(path.join(RAIZ, dockerfile), "utf8")).toContain(
        `org.opencontainers.image.source="${repo}"`,
      );
    }
  });

  it.each([undefined, "registry.example/outro-dono"])(
    "ghcr_status consulta token e manifesto no IMG_NS (%s)",
    (namespace) => {
      const ns = namespace ?? imgNs();
      const [registry, owner] = ns.split("/");
      const saida = execFileSync(
        "bash",
        [
          "-c",
          `
        source hostgator-setup-kit/_common.sh
        if [ -n "$1" ]; then IMG_NS="$1"; fi
        curl() {
          local arg
          for arg in "$@"; do
            case "$arg" in
              https://*/token[?]*) printf '%s\\n' "$arg" >> "$log"; printf '{"token":"teste"}'; return;;
              https://*/v2/*) printf '%s\\n' "$arg" >> "$log"; printf '200'; return;;
            esac
          done
          return 1
        }
        log=$(mktemp)
        trap 'rm -f "$log"' EXIT
        # O dublê registra em arquivo porque a função captura stdout do curl.
        ghcr_status deskcommcrm 1.2.3
        printf '\\n'
        cat "$log"
      `,
          "teste",
          namespace ?? "",
        ],
        { cwd: RAIZ, encoding: "utf8" },
      );
      expect(saida.trim().split("\n")).toEqual([
        "200",
        `https://${registry}/token?scope=repository:${owner}/deskcommcrm:pull&service=${registry}`,
        `https://${registry}/v2/${owner}/deskcommcrm/manifests/1.2.3`,
      ]);
    },
  );

  it("o registry do kit é o mesmo do workflow de publicação", () => {
    const m = PUBLICA.match(/^\s*REGISTRY:\s*(\S+)$/m);
    expect(m, "não achei `REGISTRY:` em .github/workflows/publish-image.yml").not.toBeNull();
    expect(imgNs().split("/")[0]).toBe(m![1]);
  });

  it("o workflow ainda deriva o dono do repositório, em vez de fixar um", () => {
    // Se esta linha virar um literal, o namespace passa a ter três donos e um
    // fork perde a única parte que já funcionava sozinha para ele.
    expect(PUBLICA).toContain(
      "images: ${{ env.REGISTRY }}/${{ github.repository_owner }}/${{ matrix.name }}",
    );
  });

  it("as imagens do kit são exatamente as que o workflow constrói", () => {
    const naMatriz = [...PUBLICA.matchAll(/^\s{10}- name: (\S+)$/gm)].map((m) => m[1]);
    expect(naMatriz.length, "a matriz de publish-image.yml veio vazia — o leitor cegou").toBeGreaterThanOrEqual(3);
    expect([...naMatriz].sort()).toEqual([...reposDoKit()].sort());
  });
});

describe("catraca: ninguém mais repete o namespace", () => {
  const PERMITIDO = new Set([
    "hostgator-setup-kit/_common.sh",
    "docker-compose.prod.yml",
    ".env.hostgator.example",
    "triagem/instrumentos/tests/fixtures/promessas-reais.json",
    "tests/unit/_identidade-deste-repo.ts",
    "tests/unit/namespace-das-imagens.test.ts",
    ".env",
    ".env.local",
  ]);

  function reincidentes(): string[] {
    const excluiDir = [
      ".git",
      "node_modules",
      ".next",
      "docs",
      "coverage",
      "playwright-report",
      "test-results",
      ".superpowers",
      "evidence",
      ".claude",
    ].map((d) => `--exclude-dir=${d}`);
    // `.bak`/`.orig`/`.rej`/`~` são sobra de editor e de `sed -i.bak`. Sem isto,
    // uma sabotagem local deixa o gate vermelho pelo motivo errado.
    const excluiArq = ["*.md", "*.bak", "*.orig", "*.rej", "*~"].map((g) => `--exclude=${g}`);

    let saida = "";
    try {
      saida = execFileSync(
        "grep",
        ["-rlF", NAMESPACE_DESTE_REPO, ".", ...excluiDir, ...excluiArq],
        { cwd: RAIZ, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
      );
    } catch (e) {
      const err = e as { status?: number; stderr?: string };
      if (err.status !== 1) {
        throw new Error(`a varredura do namespace não rodou (grep saiu ${err.status}): ${err.stderr ?? ""}`);
      }
    }
    return saida
      .split("\n")
      .filter(Boolean)
      .map((l) => l.replace(/^\.\//, ""))
      .filter((rel) => !PERMITIDO.has(rel))
      .sort();
  }

  it("a varredura enxerga o literal onde ele está — senão o silêncio não vale nada", () => {
    const alvo = "tests/unit/_identidade-deste-repo.ts";
    const saida = execFileSync("grep", ["-rlF", NAMESPACE_DESTE_REPO, alvo], {
      cwd: RAIZ,
      encoding: "utf8",
    });
    expect(saida.trim()).toBe(alvo);
  });

  it("o literal do namespace só aparece nos arquivos permitidos", () => {
    expect(
      reincidentes(),
      "estes arquivos voltaram a escrever o namespace à mão. Derive de IMG_NS " +
        "(shell: `source _common.sh`, ou leia-o como tests/shell/update-guard.test.sh faz; " +
        "TS: leia-o como este arquivo faz) — senão a âncora deixa de ser única e um " +
        "namespace errado fica verde em todo lugar.",
    ).toEqual([]);
  });
});
