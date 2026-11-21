import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  corridaInternaDeFork,
  donoConfiavelDoRunner,
  donoDo,
} from "./_identidade-deste-repo";

const RAIZ = process.cwd();
const COMUM = fs.readFileSync(path.join(RAIZ, "hostgator-setup-kit/_common.sh"), "utf8");

function imgNs(): string {
  const m = COMUM.match(/^IMG_NS="([^"]+)"$/m);
  if (!m?.[1]) throw new Error("não achei IMG_NS em hostgator-setup-kit/_common.sh");
  return m[1];
}

describe("o namespace das imagens é ancorado fora do diff do PR", () => {
  it("no GitHub Actions, IMG_NS pertence ao dono do repositório que executa o workflow", (ctx) => {
    const donoDoRunner = donoConfiavelDoRunner();
    if (donoDoRunner === null) return;

    if (corridaInternaDeFork()) {
      ctx.skip(
        `corrida interna do fork de ${donoDoRunner}: a âncora externa não mede ` +
          "este cenário, e cobrar aqui reprovaria um fork que está certo",
      );
      return;
    }

    expect(
      donoDo(imgNs()).toLowerCase(),
      [
        `IMG_NS=${imgNs()} não pertence ao dono confiável deste workflow (${donoDoRunner}).`,
        "Num PR para o DeskcommCRM upstream, não troque o namespace das imagens do projeto.",
        "Num fork que publica imagens próprias, rode o CI no fork e aponte IMG_NS para o dono desse fork.",
        "E num fork que NÃO publica imagens, rodando o CI dele mesmo: este vermelho não pede troca de IMG_NS — é o gate medindo um cenário que não é o seu.",
      ].join(" "),
    ).toBe(donoDoRunner.toLowerCase());
  });
});
