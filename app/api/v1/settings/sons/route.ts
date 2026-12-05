import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * /api/v1/settings/sons — organization-selected Central inbox notification sounds for
 * stage alerts and requests for a human. See `lib/notifications/sons-da-org.ts`.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import {
  BUCKET_DOS_SONS,
  TAMANHO_MAXIMO_DO_SOM,
  TIPOS_DE_SOM,
  extensaoDoAudio,
  farejarAudio,
  type TipoDeSom,
} from "@/lib/notifications/sons-da-org";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const VALIDITY_SECONDS = 3600;

type Sounds = Partial<Record<TipoDeSom, string>>;

function isSoundType(v: unknown): v is TipoDeSom {
  return typeof v === "string" && (TIPOS_DE_SOM as readonly string[]).includes(v);
}

/**
 * `null` when the read FAILED: any write must stop there. Treating the failure
 * as empty `settings` would make the next update overwrite the entire jsonb with only
 * the new sound setting.
 */
async function readConfiguration(
  orgId: string,
): Promise<{ settings: Record<string, unknown>; sons: Sounds } | null> {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  if (error) {
    logger.error("[settings/sons] leitura de organizations.settings falhou", { detail: error.message });
    return null;
  }
  const settings = ((data as { settings?: Record<string, unknown> } | null)?.settings ?? {}) as Record<string, unknown>;
  const rawValue = settings.sons_de_aviso;
  const sounds: Sounds = {};
  if (rawValue && typeof rawValue === "object") {
    for (const soundType of TIPOS_DE_SOM) {
      const path = (rawValue as Record<string, unknown>)[soundType];
      // Only paths in THIS organization: the row is writable and service_role signs the bucket URL.
      if (typeof path === "string" && path.startsWith(`${orgId}/`)) sounds[soundType] = path;
    }
  }
  return { settings, sons: sounds };
}

async function saveSounds(orgId: string, settings: Record<string, unknown>, sounds: Sounds): Promise<boolean> {
  // Admin client: RLS on `organizations` lets only platform admins write. With
  // a session client this would match zero rows and report success.
  const admin = createAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({ settings: { ...settings, sons_de_aviso: sounds } })
    .eq("id", orgId);
  return !error;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "settings_sons" });
  if (!authz.ok) return authz.response;

  // A failed read falls back to the product beep: the notification still sounds.
  const sounds = (await readConfiguration(authz.org.orgId))?.sons ?? {};
  const urls: Record<TipoDeSom, string | null> = { venda: null, pessoa: null };
  for (const soundType of TIPOS_DE_SOM) {
    const path = sounds[soundType];
    if (!path) continue;
    const { data } = await createAdminClient().storage.from(BUCKET_DOS_SONS).createSignedUrl(path, VALIDITY_SECONDS);
    urls[soundType] = data?.signedUrl ?? null;
  }
  return ok(urls, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "settings_sons" });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);
  const orgId = authz.org.orgId;

  // The `arquivo.size` check below remains authoritative. The allowance covers
  // the multipart envelope.
  const body = await readSizeLimitedBody(req, TAMANHO_MAXIMO_DO_SOM + 64 * 1024, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The sound can be at most 1 MB."),
  });
  if (!body.ok) return body.response;
  const form = await body.corpo.formData().catch(() => null);
  const soundType = form?.get("tipo");
  const uploadedFile = form?.get("arquivo");
  if (!isSoundType(soundType) || !(uploadedFile instanceof File)) {
    return fail("invalid_request", t("Choose the alert and the sound file."), 400, { requestId });
  }
  if (uploadedFile.size > TAMANHO_MAXIMO_DO_SOM) {
    return fail("payload_too_large", t("The sound can be at most 1 MB."), 413, { requestId });
  }
  const bytes = new Uint8Array(await uploadedFile.arrayBuffer());
  const detectedType = farejarAudio(bytes);
  if (!detectedType) {
    return fail("unsupported_media_type", t("The sound must be MP3, OGG, or WAV."), 415, { requestId });
  }

  // Read the setting BEFORE uploading; a failure here does not leave an orphaned file.
  const existingValue = await readConfiguration(orgId);
  if (!existingValue) return fail("internal_error", t("Error saving the sound."), 500, { requestId });

  const path = `${orgId}/${soundType}-${randomUUID()}.${extensaoDoAudio(detectedType)}`;
  const admin = createAdminClient();
  const { error: uploadError } = await admin.storage
    .from(BUCKET_DOS_SONS)
    .upload(path, Buffer.from(bytes), { contentType: detectedType, upsert: false });
  if (uploadError) {
    logger.error("[settings/sons] upload falhou", { detail: uploadError.message, requestId });
    return fail("internal_error", t("Error uploading the sound."), 500, { requestId });
  }

  const { settings, sons: sounds } = existingValue;
  const previous = sounds[soundType];
  if (!(await saveSounds(orgId, settings, { ...sounds, [soundType]: path }))) {
    await admin.storage.from(BUCKET_DOS_SONS).remove([path]);
    return fail("internal_error", t("Error saving the sound."), 500, { requestId });
  }
  // Remove the old file AFTER saving the new one. A failure here leaves a
  // small orphan, never a silent notification.
  if (previous) await admin.storage.from(BUCKET_DOS_SONS).remove([previous]);

  void audit({
    action: "settings.notification_sound_updated",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "organization",
    resourceId: orgId,
    requestId,
    metadata: { tipo: soundType, bytes: bytes.length, formato: detectedType },
  });
  return ok({ tipo: soundType }, { requestId, status: 201 });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "settings_sons" });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);
  const orgId = authz.org.orgId;

  const soundType = new URL(req.url).searchParams.get("tipo");
  if (!isSoundType(soundType)) return fail("invalid_request", t("Unknown alert."), 400, { requestId });

  const existingValue = await readConfiguration(orgId);
  if (!existingValue) return fail("internal_error", t("Error saving the sound."), 500, { requestId });
  const { settings, sons: sounds } = existingValue;
  const path = sounds[soundType];
  const remaining = { ...sounds };
  delete remaining[soundType];
  if (!(await saveSounds(orgId, settings, remaining))) {
    return fail("internal_error", t("Error saving the sound."), 500, { requestId });
  }
  if (path) await createAdminClient().storage.from(BUCKET_DOS_SONS).remove([path]);

  void audit({
    action: "settings.notification_sound_removed",
    actorUserId: authz.user.id,
    organizationId: orgId,
    resourceType: "organization",
    resourceId: orgId,
    requestId,
    metadata: { tipo: soundType },
  });
  return ok({ tipo: soundType }, { requestId });
}
