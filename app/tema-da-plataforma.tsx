import { headers } from "next/headers";

import { CABECALHO_SEM_CSS } from "@/lib/branding/sem-css-personalizado";
import { cssDoTemaDaPlataforma } from "@/lib/extensions/tema-da-plataforma";

/** O `<style>` do TEMA DA PLATAFORMA no layout raiz (#3790). */
export async function EstiloDoTemaDaPlataforma() {
  const desligada = (await headers()).get(CABECALHO_SEM_CSS) === "1";
  // Nunca lança: a leitura degrada para `null` com aviso no log. Ver o
  // cabeçalho de `lib/extensions/tema-da-plataforma.ts`.
  const css = await cssDoTemaDaPlataforma(desligada);
  if (!css) return null;
  // Conteúdo derivado de um manifesto que já passou pela allowlist de nome e
  // pela régua de forma de `lib/extensions/tema.ts`, que recusa `<` e `;}` e …
  return <style id="tema-da-plataforma" dangerouslySetInnerHTML={{ __html: css }} />;
}
