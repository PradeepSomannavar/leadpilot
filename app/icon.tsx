import { ImageResponse } from "next/og";

import { isProductBranding } from "@/lib/branding";
import { BRAND_COLORS, SYMBOL } from "@/lib/branding/design";
import { iconLetter } from "@/lib/branding/icon";
import { outputBranding, OUTPUT_NEUTRALS } from "@/lib/branding/exit";


export const dynamic = "force-dynamic";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default async function Icon() {
  const marca = await outputBranding(null);

  if (isProductBranding({ name: marca.nome, logoUrl: marca.logoUrl })) {
    // respiro que a letra tem no ramo de baixo.
    const lado = Math.round(size.width * 0.78);
    return new ImageResponse(
      (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: OUTPUT_NEUTRALS.fundo,
          }}
        >
          <svg viewBox={SYMBOL.viewBox} width={lado} height={lado}>
            <g fill={BRAND_COLORS.claro.simbolo} transform={SYMBOL.transform}>
              <path d={SYMBOL.d} />
              <rect {...SYMBOL.modulo} />
            </g>
          </svg>
        </div>
      ),
      { ...size, headers: CACHE },
    );
  }

  const letra = iconLetter(marca.nome);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: marca.accent,
          color: marca.accentFg,
          fontSize: Math.round(size.height * 0.62),
          borderRadius: 0,
        }}
      >
        {letra ?? ""}
      </div>
    ),
    { ...size, headers: CACHE },
  );
}

const CACHE = { "cache-control": "public, max-age=60, stale-while-revalidate=600" };
