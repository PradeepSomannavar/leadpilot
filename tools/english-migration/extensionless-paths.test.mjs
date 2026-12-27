import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("governance pre-commit invokes existing repository hook files", () => {
  const text = fs.readFileSync(path.join(root, "loop/hooks/pre-commit"), "utf8");
  const references = [...text.matchAll(/"\$top\/([^"]+)"/g)].map(match => match[1]);
  assert.ok(references.length > 0);
  for (const reference of references) {
    assert.ok(fs.statSync(path.join(root, reference)).isFile(), reference);
  }
});

test("contributor pre-commit invokes existing sibling hook files", () => {
  const directory = path.join(root, ".agents/skills/deskcomm-contribute/scripts/hooks");
  const text = fs.readFileSync(path.join(directory, "pre-commit"), "utf8");
  const references = [...text.matchAll(/"\$aqui\/([^"]+)"/g)].map(match => match[1]);
  assert.ok(references.length > 0);
  for (const reference of references) {
    assert.ok(fs.statSync(path.join(directory, reference)).isFile(), reference);
  }
});

test("custom executor COPY sources exist while the installed hook path stays unchanged", () => {
  const directory = path.join(root, "infra/custom-executor");
  const text = fs.readFileSync(path.join(directory, "Dockerfile"), "utf8");
  const copies = [...text.matchAll(/^COPY (.+)$/gm)].map(match => match[1].trim().split(/\s+/));
  assert.ok(copies.length > 0);
  for (const copy of copies) {
    for (const source of copy.slice(0, -1)) {
      assert.ok(fs.statSync(path.join(directory, source)).isFile(), source);
    }
  }
  assert.match(text, /^COPY only-the-that-and-our\.sh \/opt\/deskcomm\/so-o-que-e-nosso\.sh$/m);
  assert.match(text, /ACTIONS_RUNNER_HOOK_JOB_STARTED=\/opt\/deskcomm\/so-o-que-e-nosso\.sh/);
});

test("session hook invokes an existing contributor identity script", () => {
  const directory = path.join(root, ".agents/skills/deskcomm-contribute/scripts/hooks");
  const text = fs.readFileSync(path.join(directory, "session.sh"), "utf8");
  const references = [...text.matchAll(/"\$aqui\/([^"]+\.sh)"/g)].map(match => match[1]);
  assert.ok(references.length > 0);
  for (const reference of references) {
    assert.ok(fs.statSync(path.join(directory, reference)).isFile(), reference);
  }
});

test("executor installer reads existing sources and preserves installed service names", () => {
  const directory = path.join(root, "infra/custom-executor");
  const text = fs.readFileSync(path.join(directory, "install.sh"), "utf8");
  const sources = [...text.matchAll(/"\$DIR\/([^"]+)"/g)].map(match => match[1]);
  assert.ok(sources.length >= 5);
  for (const source of sources) {
    assert.ok(fs.statSync(path.join(directory, source)).isFile(), source);
  }
  assert.match(text, /install -m 0755 "\$DIR\/slot\.sh" "\$DESTINO\/vaga\.sh"/);
  assert.match(text, /install -m 0755 "\$DIR\/install\.sh" "\$DESTINO\/instalar\.sh"/);
  assert.match(text, /ExecStart=\$\{DESTINO\}\/vaga\.sh %i/);
  assert.match(text, /ExecStart=\$\{DESTINO\}\/instalar\.sh atualizar/);
});

for (const file of [
  ".agents/skills/deskcomm-operations/scripts/check-map.sh",
  ".agents/skills/deskcomm-operations/scripts/search.sh",
  ".agents/skills/deskcomm-contribute/scripts/pre-voo.sh",
]) {
  test(`${file} resolves mapped repository and skill reference files`, () => {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const references = [...text.matchAll(/"\$(?:DESKCOMM_REPO|TOPO|D|REPO|raiz)\/([^"]+)"/g)]
      .map(match => match[1])
      .filter(reference => /catalog(?:o)?\.ts$|(?:check|conferir)-mapa?\.sh$|references\/[^/]+\.md$/.test(reference));
    if (file.endsWith("pre-voo.sh")) {
      const checker = /conferir="\$raiz\/([^"]+)"/.exec(text);
      assert.ok(checker);
      references.push(checker[1]);
    }
    assert.ok(references.length > 0);
    for (const reference of references) {
      assert.ok(fs.statSync(path.join(root, reference)).isFile(), reference);
    }
    if (file.endsWith("search.sh")) {
      const skillMap = /MAPA="\$SKILL_DIR\/([^"]+)"/.exec(text);
      assert.ok(skillMap);
      const skillDirectory = path.dirname(path.dirname(path.join(root, file)));
      assert.ok(fs.statSync(path.join(skillDirectory, skillMap[1])).isFile());
    }
  });
}

test("catalog generator reads and writes the mapped extension JSON files", () => {
  const text = fs.readFileSync(path.join(root, "scripts/generate-extensions-catalog.ts"), "utf8");
  const files = [...text.matchAll(/join\(ROOT, "extensions", "([^"]+\.json)"\)/g)].map(match => match[1]);
  assert.deepEqual(files, ["catalog.json", "store.json"]);
  for (const file of files) {
    assert.ok(fs.statSync(path.join(root, "extensions", file)).isFile(), file);
  }
});

test("webhook evidence uses the mapped existing output directory", () => {
  const text = fs.readFileSync(path.join(root, "scripts/evidence-webhooks.ts"), "utf8");
  const directory = /path\.join\(process\.cwd\(\), "evidence", "([^"]+)"\)/.exec(text)?.[1];
  assert.equal(directory, "webhooks-history-and-ai");
  assert.ok(fs.statSync(path.join(root, "evidence", directory)).isDirectory());
});

function evidenceGuard(force) {
  const text = fs.readFileSync(path.join(root, "tests/qa-helpers.ts"), "utf8");
  const start = text.indexOf("const EVIDENCE_HISTORICA = new Set([");
  const end = text.indexOf('let suffixCaseConstruido = "";', start);
  assert.ok(start >= 0 && end > start);
  const guard = text.slice(start, end).replace(
    "function storesEvidence(file: string): void {",
    "function storesEvidence(file) {",
  );
  const context = vm.createContext({
    EVIDENCE: path.join(root, "evidence"),
    path,
    fs: { existsSync: () => true },
    execFileSync: () => "",
    process: { cwd: () => root, env: force ? { FORCE: "1" } : {} },
    console: { info() {} },
  });
  vm.runInContext(guard, context);
  return context.storesEvidence;
}

for (const file of [
  "wave-0-board-before.png",
  "wave-0-board-before-full.png",
  "wave-0-card-before.png",
  "wave-0-card-title-long-before.png",
  "wave-0-navigation.png",
  "wave-2-before-after.png",
  "wave4-13-before.png",
]) {
  test(`historical evidence guard refuses to overwrite ${file}`, () => {
    assert.ok(fs.statSync(path.join(root, "evidence", file)).isFile());
    assert.throws(() => evidenceGuard(false)(file), /RECUSADO sobrescrever/);
  });
}

test("historical evidence guard preserves the explicit FORCE override", () => {
  assert.doesNotThrow(() => evidenceGuard(true)("wave-0-board-before.png"));
});

test("RBAC invariant readers resolve all mapped SQL fixture sources", () => {
  const directory = path.join(root, "tests/invariants");
  const rbac = fs.readFileSync(path.join(directory, "rbac-unique-evaluation.test.ts"), "utf8");
  const fixture = /new URL\("(\.\/[^"]+\.sql)", import\.meta\.url\)/.exec(rbac)?.[1];
  const counts = /new URL\(`(\.\/[^`]+\.sql)`, import\.meta\.url\)/.exec(rbac)?.[1];
  assert.ok(fixture && counts);
  for (const file of [fixture, ...["role", "context"].map(target => counts.replace("${target}", target))]) {
    assert.ok(fs.statSync(path.join(directory, file)).isFile(), file);
  }
  const visibility = fs.readFileSync(path.join(directory, "visibility-unique-role.test.ts"), "utf8");
  const source = /new URL\("(\.\/[^"]+\.sql)", import\.meta\.url\)/.exec(visibility)?.[1];
  assert.ok(source);
  assert.ok(fs.statSync(path.join(directory, source)).isFile());
  assert.match(rbac, /"passed" : 37, "all_passed" : true/);
  assert.match(visibility, /expect\(result\.checks\)\.toBe\(116\)/);
});

test("calendar invariant reads the mapped type source", () => {
  const source = fs.readFileSync(path.join(root, "tests/invariants/calendar-vocabulary.test.ts"), "utf8");
  const file = /const TYPES = join\(process\.cwd\(\), "lib", "calendar", "([^"]+)"\)/.exec(source)?.[1];
  assert.equal(file, "types.ts");
  assert.ok(fs.statSync(path.join(root, "lib/calendar", file)).isFile());
});
