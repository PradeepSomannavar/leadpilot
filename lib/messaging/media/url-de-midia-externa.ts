/** Guarda anti-SSRF do envio de mídia por `media_url`. */
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";
import { assertDestinoResolvidoSeguro } from "@/lib/automation/outbound-ip";
import { env } from "@/lib/env";

function ehUrlAssinadaDoProprioStorage(url: URL): boolean {
  let base: URL;
  try {
    base = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  } catch {
    return false;
  }
  // `new URL` já normalizou `..`: `/storage/v1/object/sign/../../rest` não
  // chega aqui com o prefixo.
  return url.origin === base.origin && url.pathname.startsWith("/storage/v1/object/sign/");
}

/** Lança `unsafe_url:*` quando a URL não pode ser entregue ao gateway. */
export async function assertUrlDeMidiaSegura(bruta: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(bruta);
  } catch {
    throw new Error("unsafe_url:invalid");
  }
  if (ehUrlAssinadaDoProprioStorage(url)) return;
  assertSafeOutboundUrl(bruta);
  await assertDestinoResolvidoSeguro(url.hostname);
}
