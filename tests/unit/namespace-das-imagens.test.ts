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

const ROOT = process.cwd();

const COMMON = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit/_common.sh"), "utf8");
const COMPOSE = fs.readFileSync(path.join(ROOT, "docker-compose.prod.yml"), "utf8");
const PUBLIC = fs.readFileSync(path.join(ROOT, ".github/workflows/publish-image.yml"), "utf8");
const ENV_EXEMPLO = fs.readFileSync(path.join(ROOT, ".env.hostgator.example"), "utf8");





const RECADO_TO_FORK =
  "Publicando as próprias imagens? Troque o namespace em três lugares, e só neles: " +
  "IMG_NS em hostgator-setup-kit/_common.sh, o default das três linhas `image:` de " +
  "docker-compose.prod.yml, e as três *_IMAGE de .env.hostgator.example. Depois " +
  "atualize NAMESPACE_DESTE_REPO neste arquivo, e a URL do repositório em " +
  "install.sh, comecar.sh, _common.sh e nos três Dockerfiles (os casos abaixo " +
  "prendem os seis). Todo o resto deriva de IMG_NS. Se você está lendo isto no CI " +
  "do seu próprio fork, houve engano nosso: lá este caso não cobra nada.";

function imgNs(): string {
  const m = COMMON.match(/^IMG_NS="([^"]+)"$/m);
  if (!m?.[1]) throw new Error("não achei a linha IMG_NS= em hostgator-setup-kit/_common.sh");
  return m[1];
}


function reposDoKit(): string[] {
  return ["IMG_APP", "IMG_WORKER", "IMG_SCHEDULER", "IMG_VOICE_AGENT"].map((key) => {
    const m = COMMON.match(new RegExp(`^${key}="\\$\\{IMG_NS\\}/([^"]+)"$`, "m"));
    if (!m?.[1]) {
      throw new Error(
        `${key} não é mais derivada de \${IMG_NS} em _common.sh. ` +
          "Se ela passou a repetir o namespace, a fonte única deixou de existir.",
      );
    }
    return m[1];
  });
}

describe("the image namespace has one anchor, and only one", () => {
  it("IMG_NS is the literal value this repository publishes", (ctx) => {
    ctx.skip(
      corridaInternaDeFork(),
      `corrida interna do fork de ${process.env.GITHUB_REPOSITORY_OWNER}: ` +
        "o namespace das imagens é dele, não nosso",
    );
    expect(imgNs(), RECADO_TO_FORK).toBe(NAMESPACE_DESTE_REPO);
  });

  it("IMG_NS has the form <registry>/<owner> — the only one that GHCR publishes", () => {
    expect(imgNs().split("/")).toHaveLength(2);
  });
});

describe("compose's default says the same as the kit", () => {
  const KEYS = ["APP_IMAGE", "WORKER_IMAGE", "SCHEDULER_IMAGE"] as const;

  KEYS.forEach((key, i) => {
    it(`o default de ${key} usa o namespace de IMG_NS`, () => {
      const m = COMPOSE.match(new RegExp(`^\\s*image: \\$\\{${key}:-([^}]+)\\}`, "m"));
      expect(m, `não achei a linha \`image: \${${key}:-…}\` em docker-compose.prod.yml`)
        .not.toBeNull();
      expect(m![1]).toBe(`${imgNs()}/${reposDoKit()[i]}:stable`);
    });

    it(`the ${key} floor in the example .env uses the IMG_NS namespace`, () => {
      const m = ENV_EXEMPLO.match(new RegExp(`^${key}=(\\S+)`, "m"));
      expect(m, `não achei \`${key}=\` em .env.hostgator.example`).not.toBeNull();
      expect(m![1]).toBe(`${imgNs()}/${reposDoKit()[i]}:stable`);
    });
  });
});

describe("the kit points to what the CI actually publishes", () => {
  it("code defaults and source labels point to this repository", () => {
    const repo = `https://github.com/${DONO_DESTE_REPO}/DeskcommCRM`;
    for (const script of ["install.sh", "comecar.sh"]) {
      const text = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit", script), "utf8");
      expect(text).toContain(`REPO_URL="\${REPO_URL:-${repo}.git}"`);
    }
    expect(COMMON).toContain(`local url="\${1:-${repo}.git}" ref`);
    for (const dockerfile of ["Dockerfile", "Dockerfile.worker", "Dockerfile.scheduler"]) {
      expect(fs.readFileSync(path.join(ROOT, dockerfile), "utf8")).toContain(
        `org.opencontainers.image.source="${repo}"`,
      );
    }
  });

  it.each([undefined, "registry.example/outro-dono"])(
    "ghcr_status queries token and manifest in IMG_NS (%s)",
    (namespace) => {
      const ns = namespace ?? imgNs();
      const [registry, owner] = ns.split("/");
      const output = execFileSync(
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
        { cwd: ROOT, encoding: "utf8" },
      );
      expect(output.trim().split("\n")).toEqual([
        "200",
        `https://${registry}/token?scope=repository:${owner}/deskcommcrm:pull&service=${registry}`,
        `https://${registry}/v2/${owner}/deskcommcrm/manifests/1.2.3`,
      ]);
    },
  );

  it("the kit registry is the same as the publishing workflow", () => {
    const m = PUBLIC.match(/^\s*REGISTRY:\s*(\S+)$/m);
    expect(m, "não achei `REGISTRY:` em .github/workflows/publish-image.yml").not.toBeNull();
    expect(imgNs().split("/")[0]).toBe(m![1]);
  });

  it("the workflow still derives the repository owner, rather than fixing a", () => {


    expect(PUBLIC).toContain(
      "images: ${{ env.REGISTRY }}/${{ github.repository_owner }}/${{ matrix.name }}",
    );
  });

  it("the images in the kit are exactly the ones that the workflow builds", () => {
    const inMatriz = [...PUBLIC.matchAll(/^\s{10}- name: (\S+)$/gm)].map((m) => m[1]);
    expect(inMatriz.length, "a matriz de publish-image.yml veio vazia — o leitor cegou").toBeGreaterThanOrEqual(3);
    expect([...inMatriz].sort()).toEqual([...reposDoKit()].sort());
  });
});

describe("ratchet: no one repeats the namespace anymore", () => {
  const ALLOWED = new Set([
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
    const deletesDir = [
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


    const deletesArq = ["*.md", "*.bak", "*.orig", "*.rej", "*~"].map((g) => `--exclude=${g}`);

    let output = "";
    try {
      output = execFileSync(
        "grep",
        ["-rlF", NAMESPACE_DESTE_REPO, ".", ...deletesDir, ...deletesArq],
        { cwd: ROOT, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
      );
    } catch (e) {
      const err = e as { status?: number; stderr?: string };
      if (err.status !== 1) {
        throw new Error(`a varredura do namespace não rodou (grep saiu ${err.status}): ${err.stderr ?? ""}`);
      }
    }
    return output
      .split("\n")
      .filter(Boolean)
      .map((l) => l.replace(/^\.\//, ""))
      .filter((rel) => !ALLOWED.has(rel))
      .sort();
  }

  it("the scan sees the literal where it is — otherwise silence is worthless", () => {
    const target = "tests/unit/_identidade-deste-repo.ts";
    const output = execFileSync("grep", ["-rlF", NAMESPACE_DESTE_REPO, target], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(output.trim()).toBe(target);
  });

  it("namespace literal only appears in allowed files", () => {
    expect(
      reincidentes(),
      "estes arquivos voltaram a escrever o namespace à mão. Derive de IMG_NS " +
        "(shell: `source _common.sh`, ou leia-o como tests/shell/update-guard.test.sh faz; " +
        "TS: leia-o como este arquivo faz) — senão a âncora deixa de ser única e um " +
        "namespace errado fica verde em todo lugar.",
    ).toEqual([]);
  });
});
