import assert from "node:assert/strict";
import test from "node:test";
import { assertIndependentMoves, createPathInventory, rewriteModuleSpecifiers, rewritePathReferences } from "./move-paths.mjs";

const moves = [
  { from: "curso", to: "course", isFile: false },
  { from: "extensoes", to: "extensions", isFile: false },
  { from: "triagem", to: "triage", isFile: false },
  { from: "lib/cobranca", to: "lib/billing", isFile: false },
];
const inventory = createPathInventory([
  "curso/licao.ts",
  "extensoes/pacotes/example.json",
  "triagem/README.md",
  "triagem/instrumentos/tests/test_promessas.py",
  "lib/cobranca/a.ts",
]);
const rewrite = (s) => rewritePathReferences(s, moves, inventory, "entry.ts").text;

test("rewrites qualified repository paths, globs, docs links and explicit prefixes", () => {
  for (const [before, after] of [
    ["curso/licao.ts", "course/licao.ts"],
    ['"lib/cobranca"', '"lib/billing"'],
    ['"extensoes/**"', '"extensions/**"'],
    ["[guide](triagem/README.md)", "[guide](triage/README.md)"],
    ["`curso/licao.ts`", "`course/licao.ts`"],
    ['"@/curso"', '"@/course"'],
    ['"./curso"', '"./course"'],
    ["tsx curso/licao.ts", "tsx course/licao.ts"],
  ]) assert.equal(rewrite(before), after);
});

test("preserves bare words, persona contracts, keys, prose and fixture purposes", () => {
  const src = [
    'type PersonaId = "curso" | "extensoes" | "triagem";',
    'const personas = { curso: { id: "curso" }, "extensoes": true };',
    'const fixture = { purpose: "curso", text: "vende o curso online" };',
    'join(ROOT, "extensoes", "pacotes");',
    'const contracts = { "curso/licao.ts": "purpose", "lib/cobranca": true };',
    "curso extensoes triagem",
  ].join("\n");
  assert.equal(rewrite(src), src);
});

test("preserves external URLs, query values, absolute routes and unrelated paths", () => {
  for (const src of [
    '"https://example.test/curso/licao.ts"',
    '"https://example.test/?path=curso/licao.ts"',
    '"https://example.test/?path=lib/cobranca/a.ts"',
    '"https://example.test/?next=./curso/licao.ts"',
    '"https://example.test/?next=@/curso/licao.ts"',
    '"//example.test/triagem/a.md"',
    '"/curso/licao.ts"',
    '"/lib/cobranca/a.ts"',
    '"app/app/curso/page.tsx"',
    '"other/curso/licao.ts"',
    '"curso-extra/licao.ts"',
    '"C:\\\\curso\\\\licao.ts"',
  ]) assert.equal(rewrite(src), src);
});

test("rewrites alias, relative, dynamic and mock imports without changing import aliases", () => {
  const src = [
    'import { a as local } from "@/lib/cobranca/a";',
    'export { a } from "../lib/cobranca/a";',
    'const x = import("../curso/licao");',
    'vi.mock("@/lib/cobranca/a", () => ({}));',
    'import "some-package";',
  ].join("\n");
  const result = rewriteModuleSpecifiers(src, "tests/a.ts", moves);
  assert.equal(result.changes, 4);
  assert.equal(result.text, src
    .replaceAll("@/lib/cobranca/a", "@/lib/billing/a")
    .replace("../lib/cobranca/a", "../lib/billing/a")
    .replace("../curso/licao", "../course/licao"));
});

test("recomputes relative imports from the importer's new location", () => {
  const result = rewriteModuleSpecifiers('import x from "../shared";', "lib/old/a.ts", [
    { from: "lib/old", to: "lib/new/deeper", isFile: false },
  ]);
  assert.equal(result.text, 'import x from "../../shared";');
});

test("rewrites mapped files with or without source extensions", () => {
  const fileMoves = [{
    from: "lib/antigo.ts", to: "lib/english.ts", isFile: true,
    fromNoExt: "lib/antigo", toNoExt: "lib/english",
  }];
  assert.equal(rewritePathReferences('"lib/antigo.ts" `lib/antigo`', fileMoves,
    createPathInventory(["lib/antigo.ts"])).text,
    '"lib/english.ts" `lib/english`');
});

test("rewrites full root filenames but leaves ambiguous bare extensionless stems alone", () => {
  const fileMoves = [{
    from: "antigo.ts", to: "english.ts", isFile: true,
    fromNoExt: "antigo", toNoExt: "english",
  }];
  assert.equal(rewritePathReferences('"antigo.ts" "antigo" "./antigo"', fileMoves,
    createPathInventory(["antigo.ts"]), "entry.ts").text,
    '"english.ts" "antigo" "./english"');
});

test("resolves relative generic references against their source, not an unrelated root directory", () => {
  const src = 'import { seed } from "./extensoes";\nconst path = "extensoes/pacotes/example.json";';
  for (const dir of ["curso", "course"]) {
    const rel = `${dir}/semear/admin-extensoes.ts`;
    const localInventory = createPathInventory([
      `${dir}/semear/extensoes.ts`,
      "extensoes/pacotes/example.json",
    ]);
    const modules = rewriteModuleSpecifiers(src, rel, moves);
    assert.equal(modules.text, src);
    assert.equal(rewritePathReferences(modules.text, moves, localInventory, rel).text,
      src.replace("extensoes/pacotes/example.json", "extensions/pacotes/example.json"));
  }
  assert.equal(rewritePathReferences('"./curso/licao.ts"', moves, inventory).text,
    '"./curso/licao.ts"');
  assert.equal(rewritePathReferences('"./curso/licao.ts"', moves, inventory, "nested/a.ts").text,
    '"./curso/licao.ts"');
  assert.equal(rewritePathReferences('"../curso/licao.ts"', moves, inventory, "nested/a.ts").text,
    '"../course/licao.ts"');
});

test("requires tracked-path proof rather than treating arbitrary branch/runtime strings as paths", () => {
  const src = [
    'const branch = "triagem/1058-comportamento";',
    'git checkout triagem/1058-comportamento',
    'git update-ref refs/remotes/origin/triagem/pub HEAD',
    'const runtime = "triagem/nonexistent/purpose";',
    'const stem = "triagem/instrumentos/tests/test_promessas";',
    'const missing = "triagem/instrumentos/tests/missing.py";',
  ].join("\n");
  assert.equal(rewrite(src), src);
  assert.equal(rewrite('"triagem/instrumentos/tests/test_promessas.py"'),
    '"triage/instrumentos/tests/test_promessas.py"');
  assert.equal(rewrite('"triagem/instrumentos/**"'), '"triage/instrumentos/**"');
  assert.equal(rewrite('"triagem/nonexistent/**"'), '"triagem/nonexistent/**"');
  assert.equal(rewrite('"lib/cobranca/a"'), '"lib/billing/a"');
  assert.equal(rewritePathReferences('"curso/licao.ts"', moves).text, '"curso/licao.ts"');
});

test("accepts disjoint moves but rejects dependencies and overlapping endpoints", () => {
  assert.doesNotThrow(() => assertIndependentMoves(moves));
  assert.doesNotThrow(() => assertIndependentMoves([
    { from: "lib/a", to: "lib/b" }, { from: "lib/ab", to: "lib/bb" },
  ]));
  for (const second of [
    { from: "course/licoes", to: "course/lessons" },
    { from: "curso/licoes", to: "other" },
    { from: "other", to: "course/licoes" },
    { from: "other", to: "curso/licoes" },
    { from: "curso", to: "another" },
  ]) assert.throws(() => assertIndependentMoves([moves[0], second]),
    /dependent or overlapping moves:.*Split these into sequential chunks/);
});
