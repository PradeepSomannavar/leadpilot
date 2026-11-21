import "server-only";

import { randomUUID } from "node:crypto";

import type { TipoDeLogo } from "@/lib/branding/logo-arquivo";
import {
  BUCKET_DAS_FOTOS,
  extensaoDe,
  farejarTipo,
  TAMANHO_MAXIMO_DA_FOTO,
} from "@/lib/catalogo/fotos";
import { assertUrlDeMidiaSegura } from "@/lib/messaging/media/url-de-midia-externa";
import { createAdminClient } from "@/lib/supabase/admin";

/** A FOTO DA PLANILHA VIRA ARQUIVO NOSSO — a URL é só o meio de transporte. */

/** O prazo de UMA foto. Catálogo com 5 fotos lentas não pode prender a rota. */
const PRAZO_MS = 15_000;

/** Quantos saltos ainda são "o mesmo link" (http→https, CDN do feed). */
const MAXIMO_DE_SALTOS = 3;

export type ResultadoDasFotos = { ok: true; caminhos: string[] } | { ok: false; motivo: string };

interface Pedido {
  orgId: string;
  produtoId: string;
  urls: readonly string[];
  /** O `traduzir` da rota: as frases são chaves inteiras do dicionário. */
  t: (texto: string) => string;
}

function frase(modelo: string, valores: Record<string, string>): string {
  // Uma passada só, com função: a URL vem de fora e um `$&` dentro dela não
  // pode virar outra coisa na substituição.
  return modelo.replace(/\{(\w+)\}/g, (_, nome: string) => valores[nome] ?? "");
}

/** Lê o corpo aos poucos e PARA ao passar do teto — `null` quando passou. */
async function lerAteOTeto(resposta: Response): Promise<Uint8Array | null> {
  const leitor = resposta.body?.getReader();
  if (!leitor) return new Uint8Array(0);
  const pedacos: Uint8Array[] = [];
  let recebido = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    recebido += value.byteLength;
    if (recebido > TAMANHO_MAXIMO_DA_FOTO) {
      await leitor.cancel().catch(() => undefined);
      return null;
    }
    pedacos.push(value);
  }
  const bytes = new Uint8Array(recebido);
  let posicao = 0;
  for (const pedaco of pedacos) {
    bytes.set(pedaco, posicao);
    posicao += pedaco.byteLength;
  }
  return bytes;
}

/** Devolve os BYTES e o tipo, ou o motivo em português, já traduzido, para a linha. */
async function baixar(
  url: string,
  t: Pedido["t"],
): Promise<{ bytes: Uint8Array; tipo: TipoDeLogo } | { motivo: string }> {
  let alvo = url;
  for (let salto = 0; salto <= MAXIMO_DE_SALTOS; salto += 1) {
    try {
      await assertUrlDeMidiaSegura(alvo);
    } catch {
      return {
        motivo: frase(t("the photo points to an address the server can't access: {url}"), {
          url: alvo,
        }),
      };
    }

    let resposta: Response;
    try {
      resposta = await fetch(alvo, {
        redirect: "manual",
        signal: AbortSignal.timeout(PRAZO_MS),
      });
    } catch {
      return { motivo: frase(t("I couldn't download the photo: {url}"), { url: alvo }) };
    }

    const desvio = resposta.headers.get("location");
    if (resposta.status >= 300 && resposta.status < 400 && desvio) {
      try {
        alvo = new URL(desvio, alvo).toString();
      } catch {
        return { motivo: frase(t("I couldn't download the photo: {url}"), { url: alvo }) };
      }
      continue;
    }
    if (!resposta.ok) {
      return {
        motivo: frase(t("I couldn't download the photo (HTTP {status}): {url}"), {
          status: String(resposta.status),
          url: alvo,
        }),
      };
    }

    // Recusa pelo tamanho DECLARADO sem ler nada (como a rota de fotos da tela);
    // a contagem durante a leitura é o check autoritativo.
    const declarado = Number(resposta.headers.get("content-length") ?? 0);
    if (declarado > TAMANHO_MAXIMO_DA_FOTO) {
      await resposta.body?.cancel().catch(() => undefined);
      return { motivo: frase(t("the photo is over 5 MB: {url}"), { url: alvo }) };
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await lerAteOTeto(resposta);
    } catch {
      // Headers válidos não garantem corpo completo: o prazo ou a conexão
      // podem falhar durante a leitura. A recusa permite limpar fotos parciais.
      return { motivo: frase(t("I couldn't download the photo: {url}"), { url: alvo }) };
    }
    if (!bytes) {
      return { motivo: frase(t("the photo is over 5 MB: {url}"), { url: alvo }) };
    }
    const tipo = farejarTipo(bytes);
    if (!tipo) {
      return {
        motivo: frase(t("the address didn't return a JPG or PNG photo: {url}"), { url: alvo }),
      };
    }
    return { bytes, tipo };
  }

  return { motivo: frase(t("the link redirects too many times: {url}"), { url }) };
}

/** Baixa e guarda TODAS as fotos da linha, na ordem em que vieram — ou nenhuma. */
export async function guardarFotosPorUrl(pedido: Pedido): Promise<ResultadoDasFotos> {
  const { orgId, produtoId, urls, t } = pedido;
  const caminhos: string[] = [];

  const limpar = async (): Promise<void> => {
    if (caminhos.length === 0) return;
    await createAdminClient().storage.from(BUCKET_DAS_FOTOS).remove([...caminhos]);
  };

  for (const url of urls) {
    const baixada = await baixar(url, t);
    if ("motivo" in baixada) {
      await limpar();
      return { ok: false, motivo: baixada.motivo };
    }
    const { tipo } = baixada;
    const caminho = `${orgId}/${produtoId}/${randomUUID()}.${extensaoDe(tipo)}`;
    const { error } = await createAdminClient()
      .storage.from(BUCKET_DAS_FOTOS)
      .upload(caminho, baixada.bytes, { contentType: tipo, upsert: false });
    if (error) {
      await limpar();
      return { ok: false, motivo: frase(t("I couldn't store the photo: {url}"), { url }) };
    }
    caminhos.push(caminho);
  }

  return { ok: true, caminhos };
}
