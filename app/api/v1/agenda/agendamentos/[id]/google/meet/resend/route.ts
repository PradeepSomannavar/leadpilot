import { requireSupportWrite } from "@/lib/impersonate/support";
import { meetingAction } from "../_action";

/** Reenvio EXPLÍCITO do link, pedido por gente. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  return meetingAction(req, context, "resend");
}
