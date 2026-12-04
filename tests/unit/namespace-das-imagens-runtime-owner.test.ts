import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  corridaInternaDeFork,
  donoConfiavelDoRunner,
  donoDo,
} from "./_identidade-deste-repo";

const ROOT = process.cwd();
const COMMON = fs.readFileSync(path.join(ROOT, "hostgator-setup-kit/_common.sh"), "utf8");

function imgNs(): string {
  const m = COMMON.match(/^IMG_NS="([^"]+)"$/m);
  if (!m?.[1]) throw new Error("não achei IMG_NS em hostgator-setup-kit/_common.sh");
  return m[1];
}

describe("the images namespace is anchored outside the PR diff", () => {
  it("in GitHub Actions, IMG_NS belongs to the owner of the repository that runs the workflow", (ctx) => {
    const ownerDoRunner = donoConfiavelDoRunner();
    if (ownerDoRunner === null) return;

    if (corridaInternaDeFork()) {
      ctx.skip(
        `corrida interna do fork de ${ownerDoRunner}: a âncora externa não mede ` +
          "este cenário, e cobrar aqui reprovaria um fork que está certo",
      );
      return;
    }

    expect(
      donoDo(imgNs()).toLowerCase(),
      [
        `IMG_NS=${imgNs()} não pertence ao dono confiável deste workflow (${ownerDoRunner}).`,
        "Num PR para o DeskcommCRM upstream, não troque o namespace das imagens do projeto.",
        "Num fork que publica imagens próprias, rode o CI no fork e aponte IMG_NS para o dono desse fork.",
        "E num fork que NÃO publica imagens, rodando o CI dele mesmo: este vermelho não pede troca de IMG_NS — é o gate medindo um cenário que não é o seu.",
      ].join(" "),
    ).toBe(ownerDoRunner.toLowerCase());
  });
});
