/** Lê o corpo de um upload sem nunca guardar mais que `teto` bytes na memória. */
import { fail } from "@/lib/api/wrappers";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";

interface Opcoes {
  requestId: string;
  idioma?: Idioma;
  headers?: HeadersInit;
  /** A recusa por tamanho no vocabulário da rota, JÁ traduzida. */
  acimaDoTeto?: string;
  /** Código de erro do 413 quando a rota já tinha contrato próprio. */
  codigo?: string;
}

export type CorpoComTeto = { ok: true; corpo: Response } | { ok: false; response: Response };

export async function lerCorpoComTeto(
  req: Request,
  teto: number,
  opcoes: Opcoes,
): Promise<CorpoComTeto> {
  const { requestId, headers } = opcoes;
  const t = (texto: string) => traduzir(texto, opcoes.idioma ?? IDIOMA_PADRAO);
  const recusa = (response: Response): CorpoComTeto => ({ ok: false, response });
  const grande = () =>
    recusa(
      fail(
        opcoes.codigo ?? "payload_too_large",
        opcoes.acimaDoTeto ?? t("The upload exceeds the maximum accepted size."),
        413,
        { requestId, headers },
      ),
    );

  const bruto = req.headers.get("content-length");
  let limite = teto;
  if (bruto !== null) {
    if (!/^\d+$/.test(bruto.trim())) {
      return recusa(
        fail("invalid_request", t("The declared upload size is invalid."), 400, {
          requestId,
          headers,
        }),
      );
    }
    limite = Number(bruto.trim());
    if (limite > teto) return grande();
  }

  const partes: Uint8Array[] = [];
  let lidos = 0;
  if (req.body) {
    const leitor = req.body.getReader();
    try {
      while (true) {
        const { done, value } = await leitor.read();
        if (done) break;
        lidos += value.byteLength;
        if (lidos > limite) {
          await leitor.cancel().catch(() => undefined);
          return grande();
        }
        partes.push(value);
      }
    } catch {
      return recusa(
        fail("invalid_request", t("Failed to read the uploaded file."), 400, { requestId, headers }),
      );
    }
  }

  const bytes = new Uint8Array(lidos);
  let posicao = 0;
  for (const parte of partes) {
    bytes.set(parte, posicao);
    posicao += parte.byteLength;
  }
  const tipo = req.headers.get("content-type");
  return {
    ok: true,
    corpo: new Response(bytes, {
      headers: tipo ? { "content-type": tipo } : undefined,
    }),
  };
}
