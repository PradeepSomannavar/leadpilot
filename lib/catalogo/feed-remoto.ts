import "server-only";

import { assertSafeResolvedDestination } from "@/lib/automation/outbound-ip";
import { assertSafeOutboundUrl } from "@/lib/automation/outbound-url";




export const TETO_DO_FEED_BYTES = 8 * 1024 * 1024;


const DEADLINE_MS = 20_000;


const MAX_JUMPS = 3;

export type LeituraDoFeedRemoto = { ok: true; texto: string } | { ok: false; motivo: string };


async function readUpToLimit(response: Response): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > TETO_DO_FEED_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}


export async function buscarFeedDaUrl(url: string): Promise<LeituraDoFeedRemoto> {
  let destination = url;
  const deadline = AbortSignal.timeout(DEADLINE_MS);
  for (let jump = 0; jump <= MAX_JUMPS; jump += 1) {
    try {
      assertSafeOutboundUrl(destination);
      await assertSafeResolvedDestination(new URL(destination).hostname);
    } catch {
      return {
        ok: false,
        motivo: "the feed's address isn't allowed — use a public http(s) URL",
      };
    }

    let response: Response;
    try {
      response = await fetch(destination, {
        redirect: "manual",
        signal: deadline,
        headers: { accept: "application/json, text/csv;q=0.9, */*;q=0.5" },
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, motivo: `couldn't fetch the feed (${detail.slice(0, 200)})` };
    }



    if (response.status >= 300 && response.status < 400) {
      const local = response.headers.get("location");
      if (!local) return { ok: false, motivo: `the source responded ${response.status} without a destination` };
      destination = new URL(local, destination).toString();
      continue;
    }

    if (!response.ok) {
      return { ok: false, motivo: `a origem respondeu ${response.status}` };
    }

    let text: string | null;
    try {
      text = await readUpToLimit(response);
    } catch (error) {

      const detail = error instanceof Error ? error.message : String(error);
      return { ok: false, motivo: `couldn't read the feed (${detail.slice(0, 200)})` };
    }
    if (text === null) {
      return {
        ok: false,
        motivo: `o feed passa de ${Math.round(TETO_DO_FEED_BYTES / 1024 / 1024)} MB`,
      };
    }

    if (/^\s*</.test(text)) {
      return { ok: false, motivo: "the source responded with an HTML page, not a feed" };
    }
    if (text.trim() === "") return { ok: false, motivo: "the source responded with an empty feed" };
    return { ok: true, texto: text };
  }
  return { ok: false, motivo: "the feed redirected too many times" };
}
