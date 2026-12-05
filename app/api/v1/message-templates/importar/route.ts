/**
 * POST /api/v1/message-templates/importar — applies a blueprint file of
 * quick replies into the active organization (issue #1995).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { outputBranding } from "@/lib/branding/saida";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import {
  TETO_DE_ITENS_DO_BLUEPRINT,
  lerBlueprintDeRespostasRapidas,
  type MotivoDeRecusa,
} from "@/lib/templates/blueprint";

export const dynamic = "force-dynamic";

/** 2 MB. The content ceiling is 200 items × 4 KB of body (~800 KB); */
const MAX_SIZE = 2 * 1024 * 1024;

/**
 * What the database function returns. `aplicado: false` is the EXPECTED outcome of
 * "the organization already has shared replies" — the function doesn't raise for that …
 */
interface ApplyResult {
  aplicado: boolean;
  importadas: number;
}

/** Each refusal reason has its own message: "invalid" teaches nobody anything. */
function messageForReason(reason: MotivoDeRecusa): string {
  switch (reason) {
    case "formato":
      return "This file isn't a {marca} blueprint.";
    case "versao":
      return "This blueprint is from another version of the format — this installation reads version 1.";
    case "tipo":
      return "This blueprint isn't for quick replies.";
    case "itens":
      // The quantity enters the sentence: the schema refuses both an empty list and a list above
      // the ceiling for the SAME `itens` reason, and whoever has 201 replies needs to read …
      return "The file has invalid items: check the quantity (from 1 to 200), the title (up to 80), the body (up to 4096) and the shortcut (up to 40).";
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "message_templates",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  // The ceiling applies to the BYTES read, with or without `content-length`: a ceiling
  // checked only after the whole read would be decoration.
  const body = await readSizeLimitedBody(req, MAX_SIZE, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The file is over 2 MB."),
  });
  if (!body.ok) return body.response;
  const text = await body.corpo.text();

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail("invalid_request", t("The file isn't valid JSON."), 400, { requestId });
  }

  const parsed = lerBlueprintDeRespostasRapidas(raw);
  if (!parsed.ok) {
    // The brand is resolved only when the refusal cites it (format):
    const brand = parsed.motivo === "formato" ? (await outputBranding(authz.org.orgId)).nome : "";
    const refusal = t(messageForReason(parsed.motivo)).replace("{marca}", brand);
    return fail("validation_failed", refusal, 422, {
      requestId,
      details: parsed.detalhes,
    });
  }

  // `corpo` already comes trimmed from the schema. Filtering BEFORE the function keeps the
  // loss count on the reader's side of the file, and the function's `where` repeats the rule …
  const withText = parsed.itens.filter((item) => item.corpo.length > 0);
  const withoutText = parsed.itens.length - withText.length;

  if (withText.length === 0) {
    // Nothing to apply. 201 here would say "imported" for an organization that
    // received nothing — and the screen would show the empty list as success.
    return fail(
      "validation_failed",
      t(
        "This file only has audio replies, and the blueprint doesn't carry the media file. Nothing was applied.",
      ),
      422,
      { requestId, details: { sem_texto: withoutText } },
    );
  }

  const supabase = await createClient();

  // Check and write in a single call (migration 9091): the function locks by
  // organization and only writes if it's still empty — two simultaneous POSTs don't …
  const { data, error: applyError } = await supabase.rpc(
    "fn_importar_blueprint_de_respostas_rapidas",
    {
      p_org: authz.org.orgId,
      // The order is the array position (see `lib/templates/blueprint.ts`): the
      // source fraction means nothing in an organization that doesn't have it.
      p_itens: withText,
    },
  );

  if (applyError) {
    return fail("internal_error", t("Error applying the blueprint."), 500, { requestId });
  }

  const result = data as Partial<ApplyResult> | null;
  if (!result?.aplicado) {
    return fail(
      "state_conflict",
      t(
        "This organization already has shared quick replies. The blueprint is only applied where there are none — replacing or merging isn't a decision that's been made yet.",
      ),
      409,
      { requestId },
    );
  }

  const imported = result.importadas ?? 0;

  await audit({
    action: "template.imported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "message_template",
    resourceId: null,
    requestId,
    metadata: {
      // Count, never content: the audit says what the organization received.
      total: imported,
      // Nothing in the file carried media (the export doesn't take it), but the number
      // records that the replies came in as text.
      midias_importadas: 0,
      // What was left out FOR HAVING NO TEXT: the loss has to be in the trail,
      // not only in the response body the screen may not show.
      sem_texto: withoutText,
      teto: TETO_DE_ITENS_DO_BLUEPRINT,
    },
  });

  return ok(
    {
      importadas: imported,
      // Explicit in the response: whoever imported needs to know the image didn't come.
      midias_importadas: 0,
      // And that the audio-only items were left out — no hiding the loss.
      sem_texto: withoutText,
    },
    { status: 201, requestId },
  );
}
