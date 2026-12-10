"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import type { AdminWriteRejection } from "@/lib/auth/recusa-de-escrita-de-admin";
import {
  isDestinationEntryValid,
  internalDestinationsState,
  saveInternalDestinations,
} from "@/lib/automation/destinos-internos-autorizados";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";

export type UpdateInternalDestinationsResult =
  | { ok: true }
  | { ok: false; error: "invalid_input" | "write_failed"; invalidas?: readonly string[] }
  | AdminWriteRejection;

/**
 * The list of internal destinations THIS INSTALLATION can reach — decision
 * 22-d, issue #1004.
 */
const entradaSchema = z.object({
  /** One entry per line, as typed by the user. Commas also separate entries. */
  destinos: z.string().max(10_000),
});

export async function updateInternalDestinations(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateInternalDestinationsResult> {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user } = writeCheck.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };

  const items = parsed.data.destinos
    .split(/[\n,]/)
    .map((e) => e.trim())
    .filter((e) => e !== "");

  const invalid = items.filter((e) => !isDestinationEntryValid(e));
  if (invalid.length > 0) return { ok: false, error: "invalid_input", invalidas: invalid };

  // Duplicates are not a user error — they are noise. Remove them here so the
  // saved list matches the active list, as the screen promises.
  const list = [...new Set(items)];

  const previous = await internalDestinationsState();

  if (!(await saveInternalDestinations(list, user.id))) {
    return { ok: false, error: "write_failed" };
  }

  const hdrs = await headers();
  await audit({
    action: "platform.internal_destinations_updated",
    actorUserId: user.id,
    resourceType: "platform_settings",
    metadata: {
      de: previous.lista,
      para: list,
      // Without this, the first save on every installation looks like a change
      // (".env" → "database") without showing that `.env` was authoritative until then.
      vinha_do_env: previous.vemDoPiso,
    },
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent"),
  });

  revalidatePath("/admin/destinos-internos");
  return { ok: true };
}
