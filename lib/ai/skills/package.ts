/**
 * Parser de pacote de skill instalável (.zip → objeto validado). Entrada é upload de
 * terceiro (não confiável): todo erro é um erro de ENSINO em pt-br ({ ok:false, error }),
 * nunca um throw. Frontmatter do SKILL.md é lido à mão (só as chaves conhecidas) em vez
 * de com uma lib de YAML genérica — superfície de ataque menor para input não confiável.
 */
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { skillMatcherSchema, validateSkillBody, type SkillMatcher } from '../../agent-engine/agent/skills';

export interface SkillManifestEntry {
  path: string;
  size: number;
  sha256: string;
  kind: 'reference' | 'asset';
}

export interface ParsedSkillPackage {
  name: string;
  description: string;
  matcher: SkillMatcher;
  body: string;
  files: Array<{ path: string; bytes: Uint8Array; entry: SkillManifestEntry }>;
}

export type ParseSkillResult =
  | { ok: true; pkg: ParsedSkillPackage }
  | { ok: false; error: { code: string; message: string } };

const MAX_FILES = 64;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const MAX_FILE_BYTES = 1 * 1024 * 1024;
const ASSET_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'mp3', 'ogg', 'mp4']);

/**
 * Alfabeto que o STORAGE (terceiro) aceita em nome de arquivo. O pacote vira chave de objeto
 * lá ({org}/{nome}/{versionId}/{caminho}), então o nome do arquivo do zip SAI daqui e entra
 * num sistema de terceiro: quem manda na forma é o alfabeto deles, não o nosso.
 * Fonte (documentada, seção "File name restrictions"): https://supabase.com/docs/guides/storage/uploads/file-limits
 * — alfanumérico (A-Z a-z 0-9), pontuação (_ - . ' ,), especiais (! * & $ @ = ; : + ? ( )) e espaço.
 * A página NÃO documenta teto de comprimento para o nome — por isso não há asserção de tamanho aqui.
 */
export const ALFABETO_DO_NOME_NO_STORAGE = /^[A-Za-z0-9_\-.,'!*&$@=;:+?()\s]+$/;

/** Um segmento da chave só pode chegar ao Storage se couber no alfabeto de lá. */
function segmentFitsStorage(segment: string): boolean {
  return ALFABETO_DO_NOME_NO_STORAGE.test(segment);
}

function fail(code: string, message: string): ParseSkillResult {
  return { ok: false, error: { code, message } };
}

/** Caminho seguro: relativo, sem `..`, sem raiz absoluta, sem separador de Windows. */
function isSafePath(p: string): boolean {
  if (p === '' || p.startsWith('/') || p.includes('\\')) return false;
  const segments = p.split('/');
  return segments.every((s) => s !== '..' && s !== '');
}

function extensionOf(p: string): string {
  const idx = p.lastIndexOf('.');
  return idx === -1 ? '' : p.slice(idx + 1).toLowerCase();
}

/**
 * Lê só as chaves conhecidas do frontmatter (name, description, matcher.any_keywords,
 * matcher.probe_keywords, matcher.any_tags) — parser dedicado, não YAML genérico. Aceita a forma exata do
 * frontmatter de skill: `chave: valor` na raiz, `matcher:` seguido de `  any_keywords: [a, b]`
 * indentado por baixo.
 *
 * Duas formas do ecossistema que este parser aprendeu a ler (#4458): `description: |`
 * (bloco multilinha — o texto vira UMA descrição, não o literal "|") e a AUSÊNCIA de
 * `matcher` (skill publicada sem ativação por palavra). Chave desconhecida DENTRO do
 * `matcher` não é ignorada: é devolvida em `chavesDeMatcherDesconhecidas` para virar erro
 * de ensino — um typo (`any_tag`) não pode virar "skill sem matcher" em silêncio.
 *
 * Pela mesma razão, o mapa em linha (`matcher: { any_keywords: [frete] }`, YAML válido)
 * não é lido: ele volta em `matcherEmLinha` para virar erro de ensino, em vez de importar
 * como `{}` e nunca disparar. Linha em branco entre `matcher:` e as chaves é pulada.
 */
function parseFrontmatter(raw: string): {
  name?: string;
  description?: string;
  matcher: Record<string, unknown>;
  chavesDeMatcherDesconhecidas: string[];
  matcherEmLinha: boolean;
} {
  const lines = raw.split('\n');
  let name: string | undefined;
  let description: string | undefined;
  const matcher: Record<string, unknown> = {};
  const unknownMatcherKeys: string[] = [];
  let inlineMatcher = false;

  const parseInlineArray = (value: string): string[] => {
    const trimmed = value.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return [];
    const inner = trimmed.slice(1, -1).trim();
    if (inner === '') return [];
    return inner.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
  };


  const isBlockScalar = (value: string): boolean => /^[|>][+-]?$/.test(value.trim());


  const readBlockScalar = (start: number): { text: string; next: number } => {
    const parts: string[] = [];
    let j = start;
    while (j < lines.length) {
      const sub = lines[j] ?? '';
      if (sub.trim() === '') {
        parts.push('');
        j += 1;
        continue;
      }
      if (!/^\s+\S/.test(sub)) break;
      parts.push(sub.trim());
      j += 1;
    }
    return { text: parts.join(' ').replace(/\s+/g, ' ').trim(), next: j };
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^name:/.test(line)) {
      name = line.slice(line.indexOf(':') + 1).trim();
    } else if (/^description:/.test(line)) {
      const value = line.slice(line.indexOf(':') + 1).trim();
      if (isBlockScalar(value)) {
        const block = readBlockScalar(i + 1);
        description = block.text;
        i = block.next - 1;
      } else {
        description = value;
      }
    } else if (/^matcher:/.test(line)) {
      const rest = line.slice(line.indexOf(':') + 1).trim();
      if (rest !== '' && !rest.startsWith('#') && rest.replace(/\s/g, '') !== '{}') inlineMatcher = true;

      let j = i + 1;
      while (j < lines.length) {
        const sub = lines[j] ?? '';
        if (sub.trim() === '') {
          j += 1;
          continue;
        }
        if (!/^\s+\S/.test(sub)) break;
        const subTrimmed = sub.trim();
        const m = /^any_keywords:\s*(.*)$/.exec(subTrimmed);
        const p = /^probe_keywords:\s*(.*)$/.exec(subTrimmed);
        const t = /^any_tags:\s*(.*)$/.exec(subTrimmed);
        if (m) matcher.any_keywords = parseInlineArray(m[1] ?? '');
        else if (p) matcher.probe_keywords = parseInlineArray(p[1] ?? '');
        else if (t) matcher.any_tags = parseInlineArray(t[1] ?? '');
        else {
          const key = /^([A-Za-z0-9_-]+):/.exec(subTrimmed);
          if (key?.[1] !== undefined && !unknownMatcherKeys.includes(key[1])) {
            unknownMatcherKeys.push(key[1]);
          }
        }
        j += 1;
      }
      i = j - 1;
    }
  }

  return { name, description, matcher, chavesDeMatcherDesconhecidas: unknownMatcherKeys, matcherEmLinha: inlineMatcher };
}


function invalidMatcherMessage(field: string): string {
  if (field === 'any_keywords') {
    return 'The SKILL.md "matcher" has invalid "any_keywords" — use a list with at least 1 word (each one 1 to 120 characters). For a skill WITHOUT keyword activation, remove the matcher from the frontmatter.';
  }
  if (field === 'probe_keywords') {
    return 'The SKILL.md "matcher" has invalid "probe_keywords" — use a list of non-empty words (up to 50).';
  }
  if (field === 'any_tags') {
    return 'The SKILL.md "matcher" has invalid "any_tags" — use a list of non-empty tags (up to 20, each up to 40 characters).';
  }
  return 'The SKILL.md "matcher" is invalid — the fields are any_keywords, probe_keywords and any_tags, each as a list of non-empty texts.';
}


function packageRoot(entryNames: string[]): { prefixo: string } | { candidatos: string[] } {
  if (entryNames.includes('SKILL.md')) return { prefixo: '' };
  const candidateItems = entryNames.flatMap((p) => {
    const m = /^([^/]+)\/SKILL\.md$/.exec(p);
    return m === null ? [] : [m[1] as string];
  });
  if (candidateItems.length === 1) return { prefixo: `${candidateItems[0]}/` };
  return { candidatos: candidateItems };
}

export function parseSkillPackage(zipBytes: Uint8Array): ParseSkillResult {
  // Guard contra zip-bomb: fflate expõe o tamanho DECLARADO (do header local do zip) a este
  // filtro ANTES de inflar cada entrada — recusamos aqui, sem nunca descomprimir o conteúdo
  // malicioso na memória. Resíduo: um header mentiroso (originalSize menor que o real) ainda
  // passaria por este filtro — por isso os checks de byteLength pós-unzip abaixo permanecem
  // como defesa em profundidade.
  let oversize: { code: 'skill_file_too_large' | 'skill_package_too_large'; message: string } | undefined;
  let declaredTotal = 0;
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(zipBytes, {
      filter: (f) => {
        if (oversize !== undefined) return false;
        if (f.originalSize > MAX_FILE_BYTES) {
          oversize = {
            code: 'skill_file_too_large',
            message: `The file "${f.name}" is larger than ${MAX_FILE_BYTES / 1024 / 1024}MB.`,
          };
          return false;
        }
        declaredTotal += f.originalSize;
        if (declaredTotal > MAX_TOTAL_BYTES) {
          oversize = {
            code: 'skill_package_too_large',
            message: `O pacote descompactado passa de ${MAX_TOTAL_BYTES / 1024 / 1024}MB.`,
          };
          return false;
        }
        return true;
      },
    });
  } catch {
    return fail('skill_zip_invalid', 'Couldn\'t open the .zip file — check that the package isn\'t corrupted.');
  }


  if (oversize !== undefined) return fail(oversize.code, oversize.message);

  const entryNames = Object.keys(unzipped).filter((p) => !p.endsWith('/'));

  if (entryNames.length > MAX_FILES) {
    return fail('skill_too_many_files', `The package has ${entryNames.length} files — the limit is ${MAX_FILES}.`);
  }

  for (const p of entryNames) {
    if (!isSafePath(p)) {
      return fail('skill_unsafe_path', `Path not allowed in the package: "${p}" (no "..", no absolute path).`);
    }
    const rejectedByStorage = p.split('/').find((segment) => !segmentFitsStorage(segment));
    if (rejectedByStorage !== undefined) {
      return fail(
        'skill_storage_name_invalid',
        `The name "${rejectedByStorage}" has a character Storage refuses in a file name — use letters without accents, numbers, dot, hyphen, underscore or space.`,
      );
    }
  }

  let totalBytes = 0;
  for (const p of entryNames) {
    const bytes = unzipped[p];
    if (bytes === undefined) continue;
    if (bytes.byteLength > MAX_FILE_BYTES) {
      return fail('skill_file_too_large', `The file "${p}" is larger than ${MAX_FILE_BYTES / 1024 / 1024}MB.`);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_TOTAL_BYTES) {
      return fail('skill_package_too_large', `O pacote descompactado passa de ${MAX_TOTAL_BYTES / 1024 / 1024}MB.`);
    }
  }






  const root = packageRoot(entryNames);
  if ('candidatos' in root) {
    if (root.candidatos.length === 0) {
      return fail('skill_md_missing', 'The package needs a SKILL.md file at the root.');
    }
    return fail(
      'skill_md_missing',
      `The package has SKILL.md in more than one directory (${root.candidatos.join(', ')}) — it can't choose for you. Send a .zip with a single directory.`,
    );
  }
  const prefix = root.prefixo;

  const skillPath = (p: string): string | null =>
    prefix === '' ? p : p.startsWith(prefix) ? p.slice(prefix.length) : null;

  const skillMdBytes = unzipped[`${prefix}SKILL.md`];
  if (skillMdBytes === undefined) {
    return fail('skill_md_missing', 'The package needs a SKILL.md file at the root.');
  }

  const skillMdRaw = new TextDecoder('utf-8').decode(skillMdBytes);
  const fmMatch = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(skillMdRaw);
  if (!fmMatch) {
    return fail('skill_frontmatter_invalid', 'SKILL.md must start with a frontmatter delimited by "---".');
  }
  const [, frontmatterRaw, bodyRaw] = fmMatch;
  const { name, description, matcher, chavesDeMatcherDesconhecidas: unknownMatcherKeys, matcherEmLinha: inlineMatcher } = parseFrontmatter(
    frontmatterRaw ?? '',
  );

  if (name === undefined || name === '') {
    return fail('skill_frontmatter_invalid', 'SKILL.md precisa de um campo "name" no frontmatter.');
  }
  if (!segmentFitsStorage(name)) {
    return fail(
      'skill_storage_name_invalid',
      `The skill's name ("${name}") has a character Storage refuses in a file name — use letters without accents, numbers, dot, hyphen, underscore or space.`,
    );
  }
  if (description === undefined || description === '') {
    return fail('skill_frontmatter_invalid', 'SKILL.md precisa de um campo "description" no frontmatter.');
  }
  if (inlineMatcher) {
    return fail(
      'skill_frontmatter_invalid',
      'The SKILL.md "matcher" must come as a block, one key per line (e.g.: "matcher:" and below it "  any_keywords: [shipping, delivery]"); the inline form "matcher: { ... }" isn\'t read.',
    );
  }

  const unknownKey = unknownMatcherKeys[0];
  if (unknownKey !== undefined) {
    return fail(
      'skill_frontmatter_invalid',
      `The SKILL.md "matcher" has an unknown field ("${unknownKey}") — the fields are any_keywords, probe_keywords and any_tags.`,
    );
  }




  const matcherResult = skillMatcherSchema.safeParse(matcher);
  if (!matcherResult.success) {
    const field = matcherResult.error.issues[0]?.path.join('.') ?? '';
    return fail('skill_frontmatter_invalid', invalidMatcherMessage(field));
  }

  const body = (bodyRaw ?? '').trim();
  try {
    validateSkillBody(body);
  } catch (e) {
    return fail('skill_frontmatter_invalid', e instanceof Error ? e.message : 'invalid skill body');
  }

  const files: Array<{ path: string; bytes: Uint8Array; entry: SkillManifestEntry }> = [];
  for (const p of entryNames) {
    const path = skillPath(p);


    if (path === null) continue;
    if (path === 'SKILL.md') continue;
    const bytes = unzipped[p];
    if (bytes === undefined) continue;

    let kind: 'reference' | 'asset';
    if (path.startsWith('references/')) {
      kind = 'reference';
    } else if (path.startsWith('assets/')) {
      const ext = extensionOf(path);
      if (!ASSET_EXTENSIONS.has(ext)) {
        return fail('skill_asset_extension_invalid', `Extension not allowed in "${path}" — use: ${[...ASSET_EXTENSIONS].join(', ')}.`);
      }
      kind = 'asset';
    } else if (prefix !== '') {



      continue;
    } else {
      return fail(
        'skill_unexpected_path',
        `Unexpected file: "${path}" — the package only accepts SKILL.md, references/ and assets/.`,
      );
    }

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    files.push({ path: path, bytes, entry: { path: path, size: bytes.byteLength, sha256, kind } });
  }

  return {
    ok: true,
    pkg: { name, description, matcher: matcherResult.data, body, files },
  };
}
