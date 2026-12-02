import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const publish = fs.readFileSync(path.join(ROOT, ".github/workflows/publish-image.yml"), "utf8");
const release = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");


function job(yml: string, name: string): string {
  const rows = yml.split("\n");
  const i = rows.findIndex((l) => l === `  ${name}:`);
  if (i === -1) return "";
  const end = rows.findIndex((l, n) => n > i && /^ {2}[a-z-]+:$/.test(l));
  return rows.slice(i, end === -1 ? undefined : end).join("\n");
}

describe("no tag is published without being contained in main", () => {
  it("the lock job exists", () => {
    expect(job(publish, "a-tag-veio-da-main"), "a trava de procedência sumiu de publish-image.yml").not.toBe("");
  });

  it.each(["build-and-push", "imagem-do-app-sobe"])(
    "%s depends on the lock — otherwise publish it before it responds",
    (name) => {
      expect(job(publish, name)).toMatch(/needs:\s*\[[^\]]*a-tag-veio-da-main/);
    },
  );

  it("the lock accepts EXACTLY `identical` and `behind`, and nothing else", () => {
    const t = job(publish, "a-tag-veio-da-main");
    expect(t).toContain("compare/main...");

    const branch = /^\s*([a-z|]+)\)\s*echo "ok:/m.exec(t);
    expect(branch, "não achei o ramo de aceitação do `case` — a trava mudou de forma").not.toBeNull();
    expect(branch?.[1]?.split("|").sort()).toEqual(["behind", "identical"]);
  });

  it("the lock does NOT have a job `if:` — if skipped, it becomes `skipped` and the images-ok reads this as failure", () => {
    const t = job(publish, "a-tag-veio-da-main");


    expect(t.split("\n").filter((l) => /^ {4}if:/.test(l))).toEqual([]);
  });
});

describe("the tag is born in CI, and never from GITHUB_TOKEN", () => {
  it("the release uses the GitHub App token to write", () => {
    expect(release).toContain("actions/create-github-app-token");
    expect(release).toContain("secrets.RELEASE_APP_ID");
    expect(release).toContain("secrets.RELEASE_APP_PRIVATE_KEY");
  });

  it("No release job asks for writing scope to GITHUB_TOKEN", () => {
    const writes = release
      .split("\n")
      .filter((l) => /^\s+(contents|pull-requests|packages):\s*write\s*$/.test(l));
    expect(writes, "escrita pelo GITHUB_TOKEN: quem escreve aqui tem que ser o App").toEqual([]);
  });

  it("cutting the tag proves that the images came out — the failure here is silent in nature", () => {
    const t = job(release, "cortar-tag");
    expect(t, "o corte não consulta mais o registro").toMatch(/ghcr\.io\/v2\//);
    for (const img of ["deskcommcrm", "deskcomm-worker", "deskcomm-scheduler", "deskcomm-voice-agent"]) {
      expect(t, `a conferência não cobre ${img}`).toContain(img);
    }
    expect(t).toMatch(/::error::/);
  });

  it("the tag requires that the push has CONSUMED fragments, not just that there is a new version in the CHANGELOG", () => {
    const t = job(release, "cortar-tag");
    expect(t).toMatch(/git diff[^\n]*--diff-filter=D[^\n]*\.changes\//);

    expect(t).toMatch(/removidos[^\n]*-eq 0/);

    expect(t).toMatch(/deskcomm-release\[bot\]/);
  });

  it("the tag is only created in a push to main, never in any branch dispatch", () => {
    expect(job(release, "cortar-tag")).toMatch(/if:\s*github\.event_name == 'push'/);
    expect(release).toMatch(/push:\s*\n\s*branches:\s*\[main\]/);
  });
});

describe("fork without the release App does not fail each merge (PR #4462)", () => {
  const t = job(release, "cortar-tag");
  const stepDoToken = /- uses: actions\/create-github-app-token@v3\n((?: {8}.*\n)+)/.exec(t)?.[1] ?? "";

  it("the condition leaves the `env` of the job and requires BOTH secrets", () => {

    expect(t).toMatch(
      /^ {4}env:\n {6}RELEASE_APP_CADASTRADO: \$\{\{ secrets\.RELEASE_APP_ID != '' && secrets\.RELEASE_APP_PRIVATE_KEY != '' \}\}$/m,
    );
    expect(stepDoToken, "o passo do token sumiu do cortar-tag").not.toBe("");
    expect(stepDoToken).toMatch(/if: env\.RELEASE_APP_CADASTRADO == 'true'/);
  });

  it("with the App registered nothing changes: the token is born BEFORE the guard and the slug continues in Test 1", () => {


    expect(t.indexOf("actions/create-github-app-token")).toBeGreaterThan(-1);
    expect(t.indexOf("actions/create-github-app-token")).toBeLessThan(t.indexOf("name: Este push foi um corte de release?"));
    expect(t).toContain("APP_SLUG: ${{ steps.token.outputs.app-slug }}");
  });

  it("the checkout does not receive an empty token when the App step is skipped", () => {
    expect(t).toContain("token: ${{ steps.token.outputs.token || github.token }}");
  });

  it("cut without App fails loudly, before pushing the tag", () => {
    const failure = t.indexOf("env.RELEASE_APP_CADASTRADO != 'true'");
    expect(failure, "o passo que recusa corte sem App sumiu").toBeGreaterThan(-1);
    expect(failure).toBeLessThan(t.indexOf("name: Criar e empurrar a tag"));
  });
});
