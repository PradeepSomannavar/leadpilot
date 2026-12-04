import "server-only";

import { randomUUID } from "node:crypto";

import type { LogoType } from "@/lib/branding/logo-arquivo";
import {
  PHOTO_BUCKET,
  extensionOf,
  sniffType,
  MAX_PHOTO_SIZE,
} from "@/lib/catalogo/fotos";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";
import { createAdminClient } from "@/lib/supabase/admin";




const DEADLINE_MS = 15_000;


const MAX_JUMPS = 3;

export type PhotoResult = { ok: true; caminhos: string[] } | { ok: false; motivo: string };

interface Request {
  orgId: string;
  produtoId: string;
  urls: readonly string[];

  t: (text: string) => string;
}

function sentence(template: string, values: Record<string, string>): string {


  return template.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? "");
}


async function readUpToLimit(response: Response): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const pieces: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > MAX_PHOTO_SIZE) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    pieces.push(value);
  }
  const bytes = new Uint8Array(received);
  let position = 0;
  for (const piece of pieces) {
    bytes.set(piece, position);
    position += piece.byteLength;
  }
  return bytes;
}


async function download(
  url: string,
  t: Request["t"],
): Promise<{ bytes: Uint8Array; tipo: LogoType } | { motivo: string }> {
  let target = url;
  for (let jump = 0; jump <= MAX_JUMPS; jump += 1) {
    try {
      await assertUrlDeMidiaSegura(target);
    } catch {
      return {
        motivo: sentence(t("the photo points to an address the server can't access: {url}"), {
          url: target,
        }),
      };
    }

    let response: Response;
    try {
      response = await fetch(target, {
        redirect: "manual",
        signal: AbortSignal.timeout(DEADLINE_MS),
      });
    } catch {
      return { motivo: sentence(t("I couldn't download the photo: {url}"), { url: target }) };
    }

    const deviation = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && deviation) {
      try {
        target = new URL(deviation, target).toString();
      } catch {
        return { motivo: sentence(t("I couldn't download the photo: {url}"), { url: target }) };
      }
      continue;
    }
    if (!response.ok) {
      return {
        motivo: sentence(t("I couldn't download the photo (HTTP {status}): {url}"), {
          status: String(response.status),
          url: target,
        }),
      };
    }



    const declared = Number(response.headers.get("content-length") ?? 0);
    if (declared > MAX_PHOTO_SIZE) {
      await response.body?.cancel().catch(() => undefined);
      return { motivo: sentence(t("the photo is over 5 MB: {url}"), { url: target }) };
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await readUpToLimit(response);
    } catch {


      return { motivo: sentence(t("I couldn't download the photo: {url}"), { url: target }) };
    }
    if (!bytes) {
      return { motivo: sentence(t("the photo is over 5 MB: {url}"), { url: target }) };
    }
    const type = sniffType(bytes);
    if (!type) {
      return {
        motivo: sentence(t("the address didn't return a JPG or PNG photo: {url}"), { url: target }),
      };
    }
    return { bytes, tipo: type };
  }

  return { motivo: sentence(t("the link redirects too many times: {url}"), { url }) };
}


export async function storePhotosByUrl(request: Request): Promise<PhotoResult> {
  const { orgId, produtoId: productId, urls, t } = request;
  const paths: string[] = [];

  const clear = async (): Promise<void> => {
    if (paths.length === 0) return;
    await createAdminClient().storage.from(PHOTO_BUCKET).remove([...paths]);
  };

  for (const url of urls) {
    const downloaded = await download(url, t);
    if ("motivo" in downloaded) {
      await clear();
      return { ok: false, motivo: downloaded.motivo };
    }
    const { tipo: type } = downloaded;
    const path = `${orgId}/${productId}/${randomUUID()}.${extensionOf(type)}`;
    const { error } = await createAdminClient()
      .storage.from(PHOTO_BUCKET)
      .upload(path, downloaded.bytes, { contentType: type, upsert: false });
    if (error) {
      await clear();
      return { ok: false, motivo: sentence(t("I couldn't store the photo: {url}"), { url }) };
    }
    paths.push(path);
  }

  return { ok: true, caminhos: paths };
}
