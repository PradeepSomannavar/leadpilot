import type { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { platformAdminWriteFailure, requirePlatformAdminWrite } from "@/lib/auth/requirePlatformAdmin";
import { loadAuthUser } from "@/lib/auth/server";
import { requireSupportWrite } from "@/lib/impersonate/support";

export async function POST(_req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  if (!(await loadAuthUser())) return fail("unauthenticated", "Log in to continue.", 401);
  try {
    await requirePlatformAdminWrite();
  } catch (error) {
    return platformAdminWriteFailure(error, undefined, "Only the server owner can manage updates.");
  }

  return fail("not_found", "In-app updates and rollbacks have been retired. Update through Docker on the server.", 410);
}
