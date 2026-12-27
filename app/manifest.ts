import type { MetadataRoute } from "next";

import { browserBarColors } from "@/lib/branding/browser-bar";
import { iconSuffix } from "@/lib/branding/icon";
import { installationBranding } from "@/lib/branding/installation";
import { PRODUCT_SCALE } from "@/lib/branding/product-schedule";
import { outputBranding } from "@/lib/branding/exit";
import { translate } from "@/lib/i18n/dicionario";
import { visitorLanguage } from "@/lib/i18n/languageAnonimo";

export const dynamic = "force-dynamic";

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const marca = await outputBranding(null);
  const linha = await installationBranding();
  const versao = iconSuffix(linha?.favicon_path);
  const cor = browserBarColors(PRODUCT_SCALE)[0]?.color;
  const idioma = await visitorLanguage(null);
  return {
    id: "/app",
    name: marca.nome,
    short_name: marca.nome,
    description: translate("Support and sales over WhatsApp, on your phone too.", idioma),
    display: "standalone",
    start_url: "/app",
    scope: "/",
    ...(cor ? { background_color: cor, theme_color: cor } : {}),
    icons: [
      { src: `/app-icon/192${versao}`, sizes: "192x192", type: "image/png" },
      { src: `/app-icon/512${versao}`, sizes: "512x512", type: "image/png" },
      { src: `/app-icon/maskable${versao}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
