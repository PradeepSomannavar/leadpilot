import { ok } from "@/lib/api/wrappers";
import { extensionFailure, requireExtensionPlatform } from "@/lib/extensions/http";
import { listModules } from "@/lib/modulos/service";

export const dynamic = "force-dynamic";

/** Catalog of installable modules and what is already installed on this instance (ADR-0002, D3). */
export async function GET(): Promise<Response> {
  try {
    const authz = await requireExtensionPlatform();
    if (!authz.ok) return authz.response;
    return ok(await listModules(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return extensionFailure(error);
  }
}
