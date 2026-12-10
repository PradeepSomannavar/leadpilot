"use client";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { translate } from "./dicionario";
import { normalizeLanguage, IDIOMA_PADRAO, type Idioma } from "./idiomas";


const Ctx = createContext<{ idioma: Idioma; aplicar: (i: Idioma) => void }>({
  idioma: IDIOMA_PADRAO,
  aplicar: () => {},
});


let languageOutside: Idioma = IDIOMA_PADRAO;

export function currentLanguage(): Idioma {
  return languageOutside;
}

export function IdiomaProvider({
  locale,
  children,
}: {
  locale: string | null | undefined;
  children: React.ReactNode;
}) {
  const ofServer = normalizeLanguage(locale);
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


  return useMemo(() => (textLocal: string) => translate(textLocal, idioma), [idioma]);
}


export function useIdioma(): Idioma {
  return useContext(Ctx).idioma;
}


export function useApplyLanguage(): (idioma: Idioma) => void {
  return useContext(Ctx).aplicar;
}
