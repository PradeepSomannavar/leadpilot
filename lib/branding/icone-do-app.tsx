import { ImageResponse } from "next/og";

import { isProductBranding } from "@/lib/branding";
import { logger } from "@/lib/logger";

import { BRAND_COLORS, SYMBOL } from "./desenho";
import { iconLetter } from "./icone";
import {
  storageBase,
  pathMatchesPrefix,
  INSTALLATION_PREFIX,
  MAX_LOGO_SIZE,
  publicLogoUrl,
} from "./logo";
import { sniffType } from "./logo-arquivo";
import { type OutputBranding, OUTPUT_NEUTRALS } from "./saida";


export async function readIconFile(
  pathLocal: string | null | undefined,
): Promise<string | null> {
  const base = storageBase();
  if (!pathLocal || !base || !pathMatchesPrefix(pathLocal, INSTALLATION_PREFIX)) return null;
  try {
    const response = await fetch(publicLogoUrl(pathLocal, base), {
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
      if (size > MAX_LOGO_SIZE) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
    const bytes = Buffer.concat(parts);
    const type = sniffType(bytes);
    return type ? `data:${type};base64,${bytes.toString("base64")}` : null;
  } catch {
    logger.warn("marca: arquivo do ícone indisponível; usando o desenho da instalação");
    return null;
  }
}


export async function generateAppIcon(
  side: 180 | 192 | 512,
  brand: OutputBranding,
  file: string | null,
  content = 1,
): Promise<ArrayBuffer> {
  const box = Math.round(side * content);
  const draw = (image: string | null) => {
    const product = isProductBranding({ name: brand.nome, logoUrl: brand.logoUrl });
    return new ImageResponse(
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: image || product ? OUTPUT_NEUTRALS.fundo : brand.accent,
          color: brand.accentFg,
          fontSize: Math.round(box * 0.62),
        }}
      >
        {image ? (

          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" width={box} height={box} style={{ objectFit: "contain" }} />
        ) : product ? (
          <svg
            viewBox={SYMBOL.viewBox}
            width={Math.round(box * 0.78)}
            height={Math.round(box * 0.78)}
          >
            <g fill={BRAND_COLORS.claro.simbolo} transform={SYMBOL.transform}>
              <path d={SYMBOL.d} />
              <rect {...SYMBOL.modulo} />
            </g>
          </svg>
        ) : (
          (iconLetter(brand.nome) ?? "")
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
