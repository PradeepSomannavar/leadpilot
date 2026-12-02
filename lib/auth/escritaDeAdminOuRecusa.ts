import { requirePlatformAdminEscrita, type PlatformAdminContext } from "@/lib/auth/requirePlatformAdmin";
import { EscritaDePlatformAdminNegada, type RecusaDeEscritaDeAdmin } from "@/lib/auth/recusa-de-escrita-de-admin";


export async function escritaDeAdminOuRecusa(): Promise<
  { ok: true; ctx: PlatformAdminContext } | RecusaDeEscritaDeAdmin
> {
  try {
    return { ok: true, ctx: await requirePlatformAdminEscrita() };
  } catch (err) {
    if (err instanceof EscritaDePlatformAdminNegada) return { ok: false, error: err.code };
    throw err;
  }
}
