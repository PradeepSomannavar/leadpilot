import { ImageResponse } from "next/og";

import { marcaEhADoProduto } from "@/lib/branding";
import { logger } from "@/lib/logger";

import { CORES_DA_MARCA, SIMBOLO } from "./desenho";
import { letraDoIcone } from "./icone";
import {
  baseDoStorage,
  caminhoBateComPrefixo,
  PREFIXO_DA_INSTALACAO,
  TAMANHO_MAXIMO_DO_LOGO,
  urlPublicaDoLogo,
} from "./logo";
import { farejarTipo } from "./logo-arquivo";
import { type MarcaDeSaida, NEUTROS_DE_SAIDA } from "./saida";


export async function lerArquivoDoIcone(
  pathLocal: string | null | undefined,
): Promise<string | null> {
  const base = baseDoStorage();
  if (!pathLocal || !base || !caminhoBateComPrefixo(pathLocal, PREFIXO_DA_INSTALACAO)) return null;
  try {
    const response = await fetch(urlPublicaDoLogo(pathLocal, base), {
      redirect: "error",
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
    });
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > TAMANHO_MAXIMO_DO_LOGO) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
    const bytes = Buffer.concat(parts);
    const type = farejarTipo(bytes);
    return type ? `data:${type};base64,${bytes.toString("base64")}` : null;
  } catch {
    logger.warn("marca: arquivo do ícone indisponível; usando o desenho da instalação");
    return null;
  }
}


export async function gerarIconeDoApp(
  side: 180 | 192 | 512,
  brand: MarcaDeSaida,
  file: string | null,
  content = 1,
): Promise<ArrayBuffer> {
  const box = Math.round(side * content);
  const draw = (image: string | null) => {
    const product = marcaEhADoProduto({ name: brand.nome, logoUrl: brand.logoUrl });
    return new ImageResponse(
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: image || product ? NEUTROS_DE_SAIDA.fundo : brand.accent,
          color: brand.accentFg,
          fontSize: Math.round(box * 0.62),
        }}
      >
        {image ? (

          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" width={box} height={box} style={{ objectFit: "contain" }} />
        ) : product ? (
          <svg
            viewBox={SIMBOLO.viewBox}
            width={Math.round(box * 0.78)}
            height={Math.round(box * 0.78)}
          >
            <g fill={CORES_DA_MARCA.claro.simbolo} transform={SIMBOLO.transform}>
              <path d={SIMBOLO.d} />
              <rect {...SIMBOLO.modulo} />
            </g>
          </svg>
        ) : (
          (letraDoIcone(brand.nome) ?? "")
        )}
      </div>,
      { width: side, height: side },
    ).arrayBuffer();
  };
  try {
    return await draw(file);
  } catch (error) {
    if (!file) throw error;
    logger.warn("marca: não foi possível desenhar o arquivo do ícone; usando a inicial");
    return draw(null);
  }
}
