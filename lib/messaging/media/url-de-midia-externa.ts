/** Guarda anti-SSRF do envio de mídia por `media_url`. */
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";
import { env } from "@/lib/env";

function isUrlSignedOfOwnStorage(url: URL): boolean {
  let base: URL;
  try {
    base = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  } catch {
    return false;
  }


  return url.origin === base.origin && url.pathname.startsWith("/storage/v1/object/sign/");
}


export async function assertUrlDeMidiaSegura(raw: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("unsafe_url:invalid");
  }
  if (isUrlSignedOfOwnStorage(url)) return;
  assertSafeOutboundUrl(raw);
  await assertSafeResolvedDestination(url.hostname);
}
