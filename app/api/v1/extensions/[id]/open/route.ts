import { ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { capabilityDestination } from "@/lib/extensions/capabilities";
import {
  ExtensionServiceError,
  extensionFailure,
  extensionId,
  requireExtensionOrganization,
} from "@/lib/extensions/http";
import { extensionRequestJson, openRequestSchema } from "@/lib/extensions/requests";
import { loadExtensionGuide } from "@/lib/extensions/service";
import { requireSupportWrite } from "@/lib/impersonate/support";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const denied = await requireSupportWrite();
    if (denied) return denied;
    const authz = await requireRole("viewer", { resource: "organization_extensions" });
    if (!authz.ok) return authz.response;
    requireExtensionOrganization(request, authz.org.orgId);
    const input = openRequestSchema.parse(await extensionRequestJson(request));
    const guide = await loadExtensionGuide(authz.org.orgId, extensionId((await context.params).id));
    if (guide.revision !== input.expected_revision) {
      throw new ExtensionServiceError(
        "extension_revision_conflict",
        "The configuration changed in another session. Reload before continuing.",
      );
    }
    // The card must exist in the CURRENT version. A tab opened before a version switch
    // might request an action that the installed version no longer provides. …
    const card = (guide.manifest.contributions.crm_cards ?? []).find((item) => item.id === input.card_id);
    if (card?.action.capability !== input.capability) {
      throw new ExtensionServiceError(
        "extension_card_unavailable",
        "This card doesn't exist in the installed version. We reloaded the guide.",
      );
    }
    // The destination comes from the MAP, never a literal. This still hardcoded `/app/tasks`
    // after ADR-0003 introduced six destinations:
    const href = capabilityDestination(input.capability);
    if (!href) {
      throw new ExtensionServiceError(
        "extension_card_unavailable",
        "This card doesn't exist in the installed version. We reloaded the guide.",
      );
    }
    return ok({ href });
  } catch (error) {
    return extensionFailure(error);
  }
}
