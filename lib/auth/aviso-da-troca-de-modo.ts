/** O AVISO DE QUE A TROCA DE MODO AINDA NÃO CHEGOU AO GOTRUE — issue #1668. */
import { lerConfigPublicaDoGoTrue, type ConfigPublicaDoGoTrue } from "@/lib/auth/convite-no-gotrue";
import type { ModoDeCadastro } from "@/lib/auth/politica-de-cadastro";

/** O `disable_signup` que o GoTrue DEVERIA estar aplicando para este modo. */
export function disableSignupEsperado(modo: ModoDeCadastro): boolean {
  return modo === "so_convite";
}

/** Mesmo tamanho do prazo de `estadoDoProvedorGoogle` (#1652). */
const PRAZO_MS = 4_000;

/**
 * Lê as settings do GoTrue com prazo; o que não vier em `PRAZO_MS` vira
 * `null`, que é o mesmo "não sei" de uma leitura que falhou.
 */
function lerComPrazo(): Promise<ConfigPublicaDoGoTrue | null> {
  return new Promise((resolver) => {
    const relogio = setTimeout(() => resolver(null), PRAZO_MS);
    lerConfigPublicaDoGoTrue().then(
      (config) => {
        clearTimeout(relogio);
        resolver(config);
      },
      () => {
        clearTimeout(relogio);
        resolver(null);
      },
    );
  });
}

/**
 * `/admin/cadastro` precisa contar esta troca? `false` também é a resposta
 * certa quando o GoTrue está igual OU quando não deu para perguntar a ele.
 */
export async function haAvisoDeTrocaDeModo(modo: ModoDeCadastro): Promise<boolean> {
  const config = await lerComPrazo();
  if (config === null) return false;
  return config.disable_signup !== disableSignupEsperado(modo);
}
