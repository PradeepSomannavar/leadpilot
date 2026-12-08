/** Lê o corpo de um upload sem nunca guardar mais que `teto` bytes na memória. */
import { fail } from "@/lib/api/wrappers";
import { translate } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

interface Options {
  requestId: string;
  idioma?: Idioma;
  headers?: HeadersInit;

  acimaDoTeto?: string;

  codigo?: string;
}

export type SizeLimitedBody = { ok: true; corpo: Response } | { ok: false; response: Response };

export async function readSizeLimitedBody(
  req: Request,
  cap: number,
  options: Options,
): Promise<SizeLimitedBody> {
  const { requestId, headers } = options;
  const t = (text: string) => translate(text, options.idioma ?? IDIOMA_PADRAO);
  const refusal = (response: Response): SizeLimitedBody => ({ ok: false, response });
  const large = () =>
    refusal(
      fail(
        options.codigo ?? "payload_too_large",
        options.acimaDoTeto ?? t("The upload exceeds the maximum accepted size."),
        413,
        { requestId, headers },
      ),
    );

  const raw = req.headers.get("content-length");
  let limit = cap;
  if (raw !== null) {
    if (!/^\d+$/.test(raw.trim())) {
      return refusal(
        fail("invalid_request", t("The declared upload size is invalid."), 400, {
          requestId,
          headers,
        }),
      );
    }
    limit = Number(raw.trim());
    if (limit > cap) return large();
  }

  const parts: Uint8Array[] = [];
  let readValues = 0;
  if (req.body) {
    const reader = req.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        readValues += value.byteLength;
        if (readValues > limit) {
          await reader.cancel().catch(() => undefined);
          return large();
        }
        parts.push(value);
      }
    } catch {
      return refusal(
        fail("invalid_request", t("Failed to read the uploaded file."), 400, { requestId, headers }),
      );
    }
  }

  const bytes = new Uint8Array(readValues);
  let position = 0;
  for (const part of parts) {
    bytes.set(part, position);
    position += part.byteLength;
  }
  const type = req.headers.get("content-type");
  return {
    ok: true,
    corpo: new Response(bytes, {
      headers: type ? { "content-type": type } : undefined,
    }),
  };
}
