"use client";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { traduzir } from "./dicionario";
import { normalizarIdioma, IDIOMA_PADRAO, type Idioma } from "./idiomas";


const Ctx = createContext<{ idioma: Idioma; aplicar: (i: Idioma) => void }>({
  idioma: IDIOMA_PADRAO,
  aplicar: () => {},
});


let languageOutside: Idioma = IDIOMA_PADRAO;

export function idiomaAtual(): Idioma {
  return languageOutside;
}

export function IdiomaProvider({
  locale,
  children,
}: {
  locale: string | null | undefined;
  children: React.ReactNode;
}) {
  const ofServer = normalizarIdioma(locale);
  const [idioma, setLanguage] = useState<Idioma>(ofServer);

  useEffect(() => {
    setLanguage(ofServer);
  }, [ofServer]);


  useEffect(() => {
    languageOutside = idioma;
    document.documentElement.lang = idioma;
    return () => {
      languageOutside = IDIOMA_PADRAO;
    };
  }, [idioma]);

  const valueLocal = useMemo(() => ({ idioma, aplicar: setLanguage }), [idioma]);
  return <Ctx.Provider value={valueLocal}>{children}</Ctx.Provider>;
}


export function useT(): (text: string) => string {
  const { idioma } = useContext(Ctx);


  return useMemo(() => (textLocal: string) => traduzir(textLocal, idioma), [idioma]);
}


export function useIdioma(): Idioma {
  return useContext(Ctx).idioma;
}


export function useAplicarIdioma(): (idioma: Idioma) => void {
  return useContext(Ctx).aplicar;
}
