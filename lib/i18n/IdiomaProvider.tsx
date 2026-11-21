"use client";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { traduzir } from "./dicionario";
import { normalizarIdioma, IDIOMA_PADRAO, type Idioma } from "./idiomas";

/** O idioma da interface, com contexto PRÓPRIO — não pendurado no de autenticação. */
const Ctx = createContext<{ idioma: Idioma; aplicar: (i: Idioma) => void }>({
  idioma: IDIOMA_PADRAO,
  aplicar: () => {},
});

/** Espelho do idioma atual fora da árvore React. */
let idiomaFora: Idioma = IDIOMA_PADRAO;

export function idiomaAtual(): Idioma {
  return idiomaFora;
}

export function IdiomaProvider({
  locale,
  children,
}: {
  locale: string | null | undefined;
  children: React.ReactNode;
}) {
  const doServidor = normalizarIdioma(locale);
  const [idioma, setIdioma] = useState<Idioma>(doServidor);

  useEffect(() => {
    setIdioma(doServidor);
  }, [doServidor]);

  // O espelho de fora da árvore segue o idioma EM VIGOR, não o do servidor:
  useEffect(() => {
    idiomaFora = idioma;
    document.documentElement.lang = idioma;
    return () => {
      idiomaFora = IDIOMA_PADRAO;
    };
  }, [idioma]);

  const valor = useMemo(() => ({ idioma, aplicar: setIdioma }), [idioma]);
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

/** `t("Assumir")` → "Asumir" para quem escolheu espanhol. */
export function useT(): (texto: string) => string {
  const { idioma } = useContext(Ctx);
  // Identidade estável: sem isto, todo `useMemo`/`useEffect` que dependa de `t`
  // reexecutaria a cada render.
  return useMemo(() => (texto: string) => traduzir(texto, idioma), [idioma]);
}

/** O idioma em vigor, para quem precisa do código e não da tradução. */
export function useIdioma(): Idioma {
  return useContext(Ctx).idioma;
}

/** Pinta a interface no idioma novo AGORA, sem esperar o servidor. */
export function useAplicarIdioma(): (idioma: Idioma) => void {
  return useContext(Ctx).aplicar;
}
