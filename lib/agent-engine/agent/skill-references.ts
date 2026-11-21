/** Leitura de reference de skill instalável (Fase 2 do épico harness — Task 6). */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LoadedSkill } from './skills';

const SKILL_ASSETS_BUCKET = 'skill-assets';

interface ManifestEntry {
  path: string;
  kind: 'reference' | 'asset';
}

function referenceEntries(manifest: readonly unknown[]): ManifestEntry[] {
  return manifest.filter(
    (m): m is ManifestEntry =>
      m !== null &&
      typeof m === 'object' &&
      typeof (m as ManifestEntry).path === 'string' &&
      (m as ManifestEntry).kind === 'reference',
  );
}

/** Gate de disponibilidade da tool (inbound-turn.ts): só oferece quando há o que ler. */
export function skillHasReferences(skill: LoadedSkill): boolean {
  return referenceEntries(skill.manifest).length > 0;
}

export type ReadSkillReferenceResult =
  | { ok: true; skill_name: string; ref_path: string; content: string }
  | { ok: false; error: { code: string; message: string } };

/**
 * `matchedSkills` é SEMPRE skillMatch.matched do turno corrente (closure de
 * inbound-turn.ts) — nunca todas as skills carregadas, por isso pedir uma skill …
 */
export async function readSkillReference(
  deps: { admin: SupabaseClient },
  input: { organizationId: string; matchedSkills: readonly LoadedSkill[]; skillName: string; refPath: string },
): Promise<ReadSkillReferenceResult> {
  const skill = input.matchedSkills.find((s) => s.name === input.skillName);
  if (skill === undefined) {
    return {
      ok: false,
      error: {
        code: 'skill_not_active',
        message: `the skill '${input.skillName}' isn't active this turn — you can only read references of skills that already matched.`,
      },
    };
  }
  const entry = referenceEntries(skill.manifest).find((e) => e.path === input.refPath);
  if (entry === undefined) {
    return {
      ok: false,
      error: {
        code: 'reference_not_found',
        message: `'${input.refPath}' isn't a known reference of the skill '${input.skillName}' — check the exact path in the manifest.`,
      },
    };
  }
  const objectPath = `${input.organizationId}/${skill.name}/${skill.versionId}/${input.refPath}`;
  const { data, error } = await deps.admin.storage.from(SKILL_ASSETS_BUCKET).download(objectPath);
  if (error || data === null) {
    return {
      ok: false,
      error: {
        code: 'reference_download_failed',
        message: 'the reference exists in the manifest but couldn\'t be read right now — carry on without it or try again.',
      },
    };
  }
  return { ok: true, skill_name: skill.name, ref_path: input.refPath, content: await data.text() };
}
