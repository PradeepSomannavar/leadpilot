import { requireSupportWrite } from "@/lib/impersonate/support";
import { POST as resolve } from "../resolver/route";
/** Retry uses exactly the same guards; never makes an HTTP request in the human request. */
export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const body: unknown = await req.json().catch(() => null);
  return resolve(
    new Request(req, {
      body: JSON.stringify({
        ...(typeof body === "object" && body !== null ? body : {}),
        choice: "retry",
      }),
    }),
    context,
  );
}
