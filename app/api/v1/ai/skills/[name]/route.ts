import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET    /api/v1/ai/skills/[name]  — reads the installed skill's body/matcher (editor)
 * PUT    /api/v1/ai/skills/[name]  — saves a new version of the body + moves the pointer …
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import {
  insertSkillVersion,
  setSkillPointer,
  skillMatcherSchema,
  validateSkillBody,
} from "@/lib/agent-engine/agent/skills";
import { getSkillsPool } from "@/lib/ai/skills/db";
import { caminhosDoManifesto, copiarArquivosDoPacote } from "@/lib/ai/skills/package-files";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const nameSchema = z.string().min(1).max(120);

const saveSkillSchema = z
  .object({
    // A single line, as in import: the description enters the skills index of the
    // turn's prefix, and a line break there builds a fake header.
    description: z.string().trim().min(1).max(500).regex(/^[^\r\n]*$/),
    body: z.string().min(1).max(60_000),
    matcher: skillMatcherSchema,
  })
  .strict();

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ name: string }> },
): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "ai_skills" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;

  const { name: rawName } = await ctx.params;
  const nameParsed = nameSchema.safeParse(decodeURIComponent(rawName));
  if (!nameParsed.success) {
    return fail("validation_failed", t("Invalid skill name."), 422, { requestId });
  }
  const name = nameParsed.data;

  const admin = createAdminClient();
  const { data: pointer, error: ptrErr } = await admin
    .from("skill_pointers")
    .select("version_id, updated_at")
    .eq("organization_id", org.orgId)
    .eq("name", name)
    .maybeSingle();
  if (ptrErr) {
    return fail("internal_error", "Error loading the skill.", 500, { requestId });
  }
  if (!pointer) {
    return fail("not_found", t("The skill isn't installed in this organization."), 404, { requestId });
  }

  const { data: version, error: versionError } = await admin
    .from("skill_versions")
    .select("id, name, description, body, matcher, manifest")
    .eq("id", pointer.version_id)
    .maybeSingle();
  if (versionError) {
    return fail("internal_error", "Error loading the skill's body.", 500, { requestId });
  }
  if (!version) {
    return fail("not_found", t("Skill version not found."), 404, { requestId });
  }

  const packageFiles = caminhosDoManifesto(
    Array.isArray(version.manifest) ? version.manifest : [],
  );

  return ok(
    {
      name: version.name,
      description: version.description,
      body: version.body,
      matcher: version.matcher,
      version_id: version.id,
      updated_at: pointer.updated_at,
      // Package skill: the text IS editable (the PUT inherits manifest + files into the
      // new version) and the screen shows what is structural — changing a file is through …
      tem_arquivos_do_pacote: packageFiles.length > 0,
      arquivos_do_pacote: packageFiles,
    },
    { requestId },
  );
}

export async function PUT(
  req: NextRequest,
  ctx: { params: Promise<{ name: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_skills" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org } = authz;

  const { name: rawName } = await ctx.params;
  const nameParsed = nameSchema.safeParse(decodeURIComponent(rawName));
  if (!nameParsed.success) {
    return fail("validation_failed", t("Invalid skill name."), 422, { requestId });
  }
  const name = nameParsed.data;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = saveSkillSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  // The editor only edits a skill ALREADY installed in this organization. Creating a new skill is the
  // .zip path, which validates the name against the Storage alphabet.
  const admin = createAdminClient();
  const { data: pointer, error: ptrErr } = await admin
    .from("skill_pointers")
    .select("version_id")
    .eq("organization_id", org.orgId)
    .eq("name", name)
    .maybeSingle();
  if (ptrErr) {
    logger.error("ai.skills.put: falha ao ler o ponteiro", { requestId, error: ptrErr.message });
    return fail("internal_error", "Error loading the skill.", 500, { requestId });
  }
  if (!pointer) {
    return fail("not_found", t("The skill isn't installed in this organization."), 404, { requestId });
  }
  // `forked_from_version_id` comes down along: the edited copy remains a copy of the
  // SAME platform version (it doesn't become manual), otherwise the new-version notice …
  const { data: current, error: versionError } = await admin
    .from("skill_versions")
    .select("manifest, forked_from_version_id")
    .eq("id", pointer.version_id)
    .maybeSingle();
  if (versionError) {
    logger.error("ai.skills.put: falha ao ler a versão atual", { requestId, error: versionError.message });
    return fail("internal_error", "Error loading the skill.", 500, { requestId });
  }
  // The package files live in Storage under the VERSION id
  // (`skill-references.ts`).
  const currentManifest = Array.isArray(current?.manifest) ? current.manifest : [];

  // Validation BEFORE the database: a content error is 422 with the message that teaches;
  // a database error is 500, without leaking the driver's message.
  try {
    validateSkillBody(parsed.data.body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return fail("validation_failed", msg.slice(0, 300), 422, { requestId });
  }

  const pool = getSkillsPool();
  let versionId: string;
  try {
    const version = await insertSkillVersion(pool, {
      tenantId: org.orgId,
      name,
      description: parsed.data.description,
      body: parsed.data.body,
      matcher: parsed.data.matcher,
      // Inheritance: the edited version keeps the package files and the link to
      // the previous copy's catalog (an edited copy remains indebted to the …
      manifest: currentManifest,
      forkedFromVersionId: current?.forked_from_version_id ?? null,
    });
    if (currentManifest.length > 0) {
      try {
        await copiarArquivosDoPacote(
          { admin },
          {
            organizationId: org.orgId,
            name,
            deVersionId: pointer.version_id,
            paraVersionId: version.id,
            manifest: currentManifest,
          },
        );
      } catch (err) {
        logger.error("ai.skills.put: falha ao herdar os arquivos do pacote", {
          requestId,
          deVersionId: pointer.version_id,
          paraVersionId: version.id,
          error: err instanceof Error ? err.message : String(err),
        });
        // Orphan version in the database (no pointer points to it) and the files
        // already copied were removed by the copy itself — the agent's screen …
        return fail(
          "internal_error",
          t("We couldn't copy the package files to the new version. Nothing changed — try again."),
          500,
          { requestId },
        );
      }
    }
    await setSkillPointer(pool, { tenantId: org.orgId, name, versionId: version.id });
    versionId = version.id;
  } catch (err) {
    logger.error("ai.skills.put: falha ao gravar a versão", {
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
    return fail("internal_error", "Error saving the skill.", 500, { requestId });
  }

  await audit({
    action: "ai.skill_saved",
    actorUserId: authUser.id,
    organizationId: org.orgId,
    resourceType: "skill_versions",
    // `resource_id` is a UUID: here the version HAS an id, so it goes.
    resourceId: versionId,
    requestId,
    metadata: {
      name,
      keywords: parsed.data.matcher.any_keywords?.length ?? 0,
      tags: parsed.data.matcher.any_tags?.length ?? 0,
    },
  });

  return ok({ name, version_id: versionId }, { requestId });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ name: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_skills" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org } = authz;

  const { name: rawName } = await ctx.params;
  const nameParsed = nameSchema.safeParse(decodeURIComponent(rawName));
  if (!nameParsed.success) {
    return fail("validation_failed", t("Invalid skill name."), 422, { requestId });
  }
  const name = nameParsed.data;

  const admin = createAdminClient();
  const { data: deleted, error } = await admin
    .from("skill_pointers")
    .delete()
    .eq("organization_id", org.orgId)
    .eq("name", name)
    .select("name");

  if (error) {
    return fail("internal_error", "Error uninstalling the skill.", 500, { requestId });
  }
  if (!deleted || deleted.length === 0) {
    return fail("not_found", t("The skill isn't installed in this organization."), 404, { requestId });
  }

  await audit({
    action: "ai.skill_uninstalled",
    actorUserId: authUser.id,
    organizationId: org.orgId,
    resourceType: "skill_pointers",
    // `resource_id` is a UUID and `skill_pointers` doesn't have one: the key is
    // (organization_id, name).
    resourceId: null,
    requestId,
    metadata: { name },
  });

  return ok({ name }, { requestId });
}
