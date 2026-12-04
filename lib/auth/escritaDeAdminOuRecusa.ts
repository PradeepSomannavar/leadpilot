import { requirePlatformAdminWrite, type PlatformAdminContext } from "@/lib/auth/requirePlatformAdmin";
import { PlatformAdminWriteDenied, type AdminWriteRejection } from "@/lib/auth/recusa-de-escrita-de-admin";


export async function requireAdminWriteOrReject(): Promise<
  { ok: true; ctx: PlatformAdminContext } | AdminWriteRejection
> {
  try {
    return { ok: true, ctx: await requirePlatformAdminWrite() };
  } catch (err) {
    if (err instanceof PlatformAdminWriteDenied) return { ok: false, error: err.code };
    throw err;
  }
}
