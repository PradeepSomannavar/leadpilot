
import { lerConfigPublicaDoGoTrue, type ConfigPublicaDoGoTrue } from "@/lib/auth/convite-no-gotrue";
import type { ModoDeCadastro } from "@/lib/auth/politica-de-cadastro";


export function disableSignupEsperado(mode: ModoDeCadastro): boolean {
  return mode === "so_convite";
}


const DEADLINE_MS = 4_000;


function readWithDeadline(): Promise<ConfigPublicaDoGoTrue | null> {
  return new Promise((resolveValue) => {
    const clock = setTimeout(() => resolveValue(null), DEADLINE_MS);
    lerConfigPublicaDoGoTrue().then(
      (config) => {
        clearTimeout(clock);
        resolveValue(config);
      },
      () => {
        clearTimeout(clock);
        resolveValue(null);
      },
    );
  });
}


export async function haAvisoDeTrocaDeModo(mode: ModoDeCadastro): Promise<boolean> {
  const config = await readWithDeadline();
  if (config === null) return false;
  return config.disable_signup !== disableSignupEsperado(mode);
}
