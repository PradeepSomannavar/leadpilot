import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { parseSkillPackage } from './package';

function makeZip(files: Record<string, string>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [p, c] of Object.entries(files)) entries[p] = strToU8(c);
  return zipSync(entries);
}

const validSkillMd = `---
name: frete-gratis
description: Explica a política de frete grátis ao cliente.
matcher:
  any_keywords: [frete, entrega]
  probe_keywords: [envio]
---
Quando o cliente perguntar sobre frete, explique a regra e confirme o CEP.`;

describe('parseSkillPackage', () => {
  it("reads SKILL.md (frontmatter → matcher/name/description, body) + references", () => {
    const zip = makeZip({ 'SKILL.md': validSkillMd, 'references/tabela.md': '# Tabela de frete\nSP: grátis' });
    const out = parseSkillPackage(zip);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.pkg.name).toBe('frete-gratis');
      expect(out.pkg.matcher.any_keywords).toEqual(['frete', 'entrega']);
      expect(out.pkg.body).toContain('confirme o CEP');
      expect(out.pkg.body).not.toContain('---');
      const ref = out.pkg.files.find((f) => f.path === 'references/tabela.md');
      expect(ref?.entry.kind).toBe('reference');
      expect(ref?.entry.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("reads frontmatter matcher.any_tags without losing package tags during import", () => {
    const withTag = `---
name: prospec-odonto
description: Abordagem para dentistas.
matcher:
  any_keywords: [dentista, odontologia]
  any_tags: [odonto, clinica]
---
Apresente-se e pergunte sobre a agenda.`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': withTag }));
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.pkg.matcher.any_keywords).toEqual(['dentista', 'odontologia']);
      expect(out.pkg.matcher.any_tags).toEqual(['odonto', 'clinica']);
    }
  });

  it("a package without any_tags stays without the field", () => {
    const out = parseSkillPackage(makeZip({ 'SKILL.md': validSkillMd }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.pkg.matcher.any_tags).toBeUndefined();
  });

  it("missing SKILL.md → guidance error", () => {
    const out = parseSkillPackage(makeZip({ 'leia.txt': 'oi' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_md_missing');
  });

  it("#4458: SKILL.md without matcher (ecosystem format) imports with empty matcher", () => {
    const withoutMatcher = `---
name: reescreve-prosa
description: |
  Reescreve texto com cara de IA para soar como a pessoa que escreveu.
  Use ao revisar ou editar prosa.
license: MIT
metadata:
  version: "1.0.0"
---
# Passo a passo
Reescreva o texto mantendo o que ele diz.`;
    const out = parseSkillPackage(makeZip({ 'humanizer-main/SKILL.md': withoutMatcher }));
    expect(out.ok).toBe(true);
    if (out.ok) {

      expect(out.pkg.matcher).toEqual({});
      expect(out.pkg.matcher.any_keywords).toBeUndefined();
      expect(out.pkg.body).toContain('Reescreva o texto');

      expect(out.pkg.description).toBe(
        'Reescreve texto com cara de IA para soar como a pessoa que escreveu. Use ao revisar ou editar prosa.',
      );
    }
  });

  it("#4458: matcher: {} in frontmatter means absent matcher (explicit use), not error", () => {
    const bodyOnly = `---\nname: x\ndescription: y\nmatcher: {}\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': bodyOnly }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.pkg.matcher).toEqual({});
  });

  it("#4458: genuinely invalid matcher (empty list item) remains rejected naming the field", () => {
    const emptyItem = `---\nname: x\ndescription: y\nmatcher:\n  any_keywords: [""]\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': emptyItem }));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.code).toBe('skill_frontmatter_invalid');
      expect(out.error.message).toContain('any_keywords');
    }
  });

  it("#4458: genuinely invalid matcher (declared empty list) remains rejected naming the field", () => {
    const emptyList = `---\nname: x\ndescription: y\nmatcher:\n  any_keywords: []\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': emptyList }));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.code).toBe('skill_frontmatter_invalid');
      expect(out.error.message).toContain('any_keywords');
    }
  });

  it("#4458: unknown matcher key is an error; a typo does not mean no matcher", () => {
    const typo = `---\nname: x\ndescription: y\nmatcher:\n  any_tag: [odonto]\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': typo }));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.code).toBe('skill_frontmatter_invalid');
      expect(out.error.message).toContain('any_tag');
    }
  });

  it("#4458: inline matcher (valid YAML unsupported by the parser) is rejected, not empty", () => {
    const inline = `---\nname: x\ndescription: y\nmatcher: { any_keywords: [frete] }\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': inline }));
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.code).toBe('skill_frontmatter_invalid');
      expect(out.error.message).toContain('The SKILL.md "matcher" must come as a block, one key per line (e.g.:');
    }
  });

  it("#4458: a blank line after matcher does not hide keywords", () => {
    const withWhitespace = `---\nname: x\ndescription: y\nmatcher:\n\n  any_keywords: [frete]\n---\ncorpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': withWhitespace }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.pkg.matcher.any_keywords).toEqual(['frete']);
  });

  it("#4458: absent matcher and matcher: {} still import with empty matcher", () => {
    for (const fm of ['', 'matcher: {}\n', 'matcher: { }\n']) {
      const out = parseSkillPackage(makeZip({ 'SKILL.md': `---\nname: x\ndescription: y\n${fm}---\ncorpo` }));
      expect(out.ok, fm).toBe(true);
      if (out.ok) expect(out.pkg.matcher).toEqual({});
    }
  });

  it("rejects path traversal", () => {
    const out = parseSkillPackage(makeZip({ 'SKILL.md': validSkillMd, '../evil.md': 'x' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_unsafe_path');
  });

  it("rejects excessive files", () => {
    const files: Record<string, string> = { 'SKILL.md': validSkillMd };
    for (let i = 0; i < 65; i++) files[`references/f${i}.md`] = 'x';
    const out = parseSkillPackage(makeZip(files));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_too_many_files');
  });

  it("rejects asset extensions outside the whitelist", () => {
    const out = parseSkillPackage(makeZip({ 'SKILL.md': validSkillMd, 'assets/x.html': '<p>oi</p>' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_asset_extension_invalid');
  });

  it("rejects paths outside references/ and assets/", () => {
    const out = parseSkillPackage(makeZip({ 'SKILL.md': validSkillMd, 'docs/readme.md': '# oi' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_unexpected_path');
  });

  it("rejects a zip bomb (entry declares >1MB uncompressed) BEFORE inflation", () => {
    const zip = makeZip({ 'SKILL.md': validSkillMd, 'references/big.md': 'a'.repeat(1_100_000) });
    const out = parseSkillPackage(zip);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_file_too_large');
  });

  it("a quoted frontmatter word becomes an unquoted word", () => {
    const withQuotes = `---
name: frete-gratis
description: Explica a política de frete grátis ao cliente.
matcher:
  any_keywords: ["frete", 'entrega']
---
corpo`;
    const out = parseSkillPackage(makeZip({ 'SKILL.md': withQuotes }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.pkg.matcher.any_keywords).toEqual(['frete', 'entrega']);
  });

  it("rejects filenames outside the Storage alphabet (key crosses to third party)", () => {
    const out = parseSkillPackage(makeZip({ 'SKILL.md': validSkillMd, 'assets/ícone.png': 'x' }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_storage_name_invalid');
  });

  it("rejects skill names outside the Storage alphabet", () => {
    const withAccent = validSkillMd.replace('name: frete-gratis', 'name: Relatório de vendas');
    const out = parseSkillPackage(makeZip({ 'SKILL.md': withAccent }));
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.error.code).toBe('skill_storage_name_invalid');
  });

  it("the accepted alphabet is Storage alphabet, not a slug: space, dot and hyphen pass", () => {
    const withSpace = validSkillMd.replace('name: frete-gratis', 'name: frete gratis');
    const out = parseSkillPackage(makeZip({ 'SKILL.md': withSpace, 'assets/capa do produto.png': 'x' }));
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.pkg.files.map((f) => f.path)).toEqual(['assets/capa do produto.png']);
  });

  it("accepts a package wrapped in a top-level directory (humanizer-main/SKILL.md)", () => {
    const out = parseSkillPackage(
      makeZip({
        'humanizer-main/SKILL.md': validSkillMd,
        'humanizer-main/references/tabela.md': '# Tabela de frete\nSP: grátis',
      }),
    );
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.pkg.name).toBe('frete-gratis');
      expect(out.pkg.files.map((f) => f.path)).toEqual(['references/tabela.md']);
      expect(out.pkg.files[0]?.entry.kind).toBe('reference');
    }
  });

  it("repository wrapper: README, LICENSE and .github/ become neither errors nor skill files", () => {
    const out = parseSkillPackage(
      makeZip({
        'humanizer-main/SKILL.md': validSkillMd,
        'humanizer-main/README.md': '# humanizer',
        'humanizer-main/LICENSE': 'MIT',
        'humanizer-main/.github/workflows/validate.yml': 'on: push',
        'humanizer-main/references/tabela.md': '# Tabela de frete\nSP: grátis',
        'README.md': 'fora do embrulho também é mobília',
      }),
    );
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.pkg.files.map((f) => f.path)).toEqual(['references/tabela.md']);
  });

  it("two top-level directories with SKILL.md refuse with the SAME code without guessing", () => {
    const out = parseSkillPackage(
      makeZip({
        'humanizer-main/SKILL.md': validSkillMd,
        'outra-skill/SKILL.md': validSkillMd,
      }),
    );
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error.code).toBe('skill_md_missing');

      expect(out.error.message).toContain('humanizer-main');
      expect(out.error.message).toContain('outra-skill');
    }
  });
});
