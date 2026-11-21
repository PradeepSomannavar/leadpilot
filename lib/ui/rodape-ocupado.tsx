"use client";

/** O CONTRATO DE OCUPAÇÃO DO RODAPÉ (issue #1305). */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

/** O `p-6` do `<main>` da casca, em px: o rodapé que já existe sem peça nenhuma. */
export const PISO_DO_RODAPE = 24;

/**
 * A variável que a casca desconta, publicada no `<html>`. Peça escrita em CSS
 * puro (um `bottom-[calc(var(--rodape-ocupado,0px)+1rem)]`) também pode lê-la.
 */
export const VARIAVEL_DA_OCUPACAO = "--rodape-ocupado";

/** Uma peça FIXA do rodapé — o que ela ocupa, declarado por quem a desenha. */
export interface PecaDoRodape {
  /** O arquivo que desenha a peça. É o dono do número — e o que o torna rastreável. */
  dono: string;
  /** Distância do fundo da janela até a borda de baixo da peça, em px. */
  distancia: number;
  /** Altura declarada da peça, em px (piso: medição real só aumenta). */
  altura: number;
}

/** Quanto do rodapé a peça ocupa: a distância até o fundo mais a altura dela. */
export function ocupacaoDaPeca(peca: PecaDoRodape, alturaMedida = 0): number {
  return Math.round(peca.distancia + Math.max(peca.altura, alturaMedida));
}

/** A reserva da tela: o MAIOR alcance declarado — peças no mesmo canto não se somam. */
export function reservaDoRodape(ocupacoes: readonly number[]): number {
  return ocupacoes.reduce((maior, ocupacao) => Math.max(maior, ocupacao), 0);
}

/**
 * O `padding-bottom` que a casca aplica. `undefined` — nenhum estilo, a classe
 * `pb-area-segura` de sempre — quando não há peça:
 */
export function estiloDaReserva(reserva: number): { paddingBottom: string } | undefined {
  if (reserva <= 0) return undefined;
  return {
    paddingBottom: `max(${PISO_DO_RODAPE}px, env(safe-area-inset-bottom, 0px), var(${VARIAVEL_DA_OCUPACAO}, 0px))`,
  };
}

interface ContratoDoRodape {
  /** O que as peças registradas ocupam agora. Zero quando não há nenhuma. */
  ocupacao: number;
  registrar: (dono: string, ocupacao: number) => () => void;
}

const ContratoCtx = createContext<ContratoDoRodape | null>(null);

/** Guarda o que cada peça viva declarou e publica a reserva. */
export function ProvedorDaOcupacaoDoRodape({ children }: { children: ReactNode }) {
  const [ocupacoes, setOcupacoes] = useState<Record<string, number>>({});

  const registrar = useCallback((dono: string, ocupacao: number) => {
    // A guarda evita re-render a cada medição que não mudou nada: `setState` com
    // o mesmo valor já não repinta, mas o objeto novo entraria no `useMemo` da …
    setOcupacoes((antes) => (antes[dono] === ocupacao ? antes : { ...antes, [dono]: ocupacao }));
    return () => {
      setOcupacoes((antes) => {
        if (!(dono in antes)) return antes;
        const depois = { ...antes };
        delete depois[dono];
        return depois;
      });
    };
  }, []);

  const ocupacao = useMemo(() => reservaDoRodape(Object.values(ocupacoes)), [ocupacoes]);

  // A variável vive no `<html>` para alcançar QUALQUER peça fixa — inclusive as
  // que não são filhas do `<main>` (o painel de chamada é irmão da casca) e as …
  useEffect(() => {
    document.documentElement.style.setProperty(VARIAVEL_DA_OCUPACAO, `${ocupacao}px`);
  }, [ocupacao]);

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(VARIAVEL_DA_OCUPACAO);
    },
    [],
  );

  const valor = useMemo(() => ({ ocupacao, registrar }), [ocupacao, registrar]);
  return <ContratoCtx.Provider value={valor}>{children}</ContratoCtx.Provider>;
}

/** O que o rodapé está ocupado agora — o número que a casca desconta. */
export function useOcupacaoDoRodape(): number {
  const contrato = useContext(ContratoCtx);
  if (!contrato) {
    throw new Error("useOcupacaoDoRodape must be inside <ProvedorDaOcupacaoDoRodape>");
  }
  return contrato.ocupacao;
}

/** A peça SAIU DE VISTA — a leitura que desempata o zero da medição (#3061). */
function saiuDeVista(elemento: HTMLElement): boolean {
  if (elemento.getClientRects().length > 0) return false;
  return getComputedStyle(elemento).display === "none";
}

/**
 * Devolve SÓ a âncora que mede a peça — a data (distância/ocupação) fica no
 * provedor, nunca no retorno.
 */
export function usePecaDoRodape(peca: PecaDoRodape): RefObject<HTMLDivElement | null> {
  const contrato = useContext(ContratoCtx);
  const ref = useRef<HTMLDivElement | null>(null);
  const [alturaMedida, setAlturaMedida] = useState(0);

  useEffect(() => {
    const elemento = ref.current;
    if (!elemento) return;
    const medir = () => {
      const altura = elemento.getBoundingClientRect().height;
      if (altura > 0) {
        setAlturaMedida(Math.ceil(altura));
        return;
      }
      // Zero é "não houve medição" no jsdom, que não faz layout;
      if (saiuDeVista(elemento)) setAlturaMedida(0);
    };
    medir();
    if (typeof ResizeObserver === "undefined") return;
    // `ResizeObserver` alcança o que o layout do React não avisa:
    const observador = new ResizeObserver(medir);
    observador.observe(elemento);
    return () => observador.disconnect();
  }, []);

  const ocupacao = ocupacaoDaPeca(peca, alturaMedida);
  const registrar = contrato?.registrar;
  useEffect(() => {
    if (!registrar) return;
    return registrar(peca.dono, ocupacao);
  }, [registrar, peca.dono, ocupacao]);

  return ref;
}
