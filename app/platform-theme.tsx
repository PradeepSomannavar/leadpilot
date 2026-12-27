import { headers } from "next/headers";

import { NO_CSS_HEADER } from "@/lib/branding/without-custom-css";
import { platformThemeCss } from "@/lib/extensions/platform-theme";

/** O `<style>` do TEMA DA PLATAFORMA no layout raiz (#3790). */
export async function PlatformThemeStyle() {
  const desligada = (await headers()).get(NO_CSS_HEADER) === "1";
  const css = await platformThemeCss(desligada);
  if (!css) return null;
  return <style id="tema-da-plataforma" dangerouslySetInnerHTML={{ __html: css }} />;
}
