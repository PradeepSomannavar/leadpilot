import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCREENING = fs.readFileSync(path.join(ROOT, "triagem/TRIAGEM.md"), "utf8");
const COMMAND = fs.readFileSync(path.join(ROOT, ".claude/commands/triagem-de-pr.md"), "utf8");

describe("PR triage carries release discipline", () => {
  it("the procedure has a pass on the version, and it points to the law", () => {
    expect(SCREENING).toMatch(/##\s+12\.\s+A versão/);
    expect(SCREENING, "o passe não aponta para docs/doctrine/versionamento.md").toContain(
      "docs/doctrine/versionamento.md",
    );
  });

  it("the fragment is charged, and whoever screens it writes it when it is missing", () => {
    expect(SCREENING).toContain(".changes/");
    expect(SCREENING).toMatch(/escreva você/i);
  });

  it("handwritten version section in CHANGELOG is blocker", () => {


    expect(SCREENING).toMatch(/escrita à mão é BLOQUEADOR|à mão é BLOQUEADOR/i);
  });

  it("the verdict states the version that the PR produces", () => {


    expect(SCREENING).toMatch(/VERSÃO:\s+<patch \| minor \| major \| nenhuma>/);
  });

  it("the frontier maintains the merge of the release PR with the maintainer", () => {

    expect(SCREENING).toMatch(/mergear o PR de release/i);
    expect(SCREENING).toMatch(/Run workflow/);
  });

  it("the command warns you of this before the file is opened", () => {


    expect(COMMAND).toMatch(/não é entrega|nao e entrega/i);
    expect(COMMAND).toContain(".changes/");
  });
});
