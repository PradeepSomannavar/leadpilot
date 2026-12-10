import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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
