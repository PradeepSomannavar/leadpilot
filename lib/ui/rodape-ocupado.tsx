"use client";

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

export const PISO_DO_RODAPE = 24;

export const VARIAVEL_DA_OCUPACAO = "--rodape-ocupado";

export interface PecaDoRodape {
  dono: string;
  distancia: number;
  altura: number;
}

export function ocupacaoDaPeca(component: PecaDoRodape, heightMeasurement = 0): number {
  return Math.round(component.distancia + Math.max(component.altura, heightMeasurement));
}

export function reservaDoRodape(occupancies: readonly number[]): number {
  return occupancies.reduce((largest, occupancy) => Math.max(largest, occupancy), 0);
}

export function estiloDaReserva(reserva: number): { paddingBottom: string } | undefined {
  if (reserva <= 0) return undefined;
  return {
    paddingBottom: `max(${PISO_DO_RODAPE}px, env(safe-area-inset-bottom, 0px), var(${VARIAVEL_DA_OCUPACAO}, 0px))`,
  };
}

interface ContractOfFooter {
  ocupacao: number;
  registrar: (owner: string, occupancyLocal: number) => () => void;
}

const ContractCtx = createContext<ContractOfFooter | null>(null);

export function ProvedorDaOcupacaoDoRodape({ children }: { children: ReactNode }) {
  const [occupanciesLocal, setOccupancies] = useState<Record<string, number>>({});

  const register = useCallback((ownerLocal: string, occupancyLocal2: number) => {
    setOccupancies((before) => (before[ownerLocal] === occupancyLocal2 ? before : { ...before, [ownerLocal]: occupancyLocal2 }));
    return () => {
      setOccupancies((beforeLocal) => {
        if (!(ownerLocal in beforeLocal)) return beforeLocal;
        const after = { ...beforeLocal };
        delete after[ownerLocal];
        return after;
      });
    };
  }, []);

  const occupancyLocal3 = useMemo(() => reservaDoRodape(Object.values(occupanciesLocal)), [occupanciesLocal]);

  useEffect(() => {
    document.documentElement.style.setProperty(VARIAVEL_DA_OCUPACAO, `${occupancyLocal3}px`);
  }, [occupancyLocal3]);

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(VARIAVEL_DA_OCUPACAO);
    },
    [],
  );

  const valueLocal = useMemo(() => ({ ocupacao: occupancyLocal3, registrar: register }), [occupancyLocal3, register]);
  return <ContractCtx.Provider value={valueLocal}>{children}</ContractCtx.Provider>;
}

export function useOcupacaoDoRodape(): number {
  const contract = useContext(ContractCtx);
  if (!contract) {
    throw new Error("useOcupacaoDoRodape must be inside <ProvedorDaOcupacaoDoRodape>");
  }
  return contract.ocupacao;
}

function leftOfView(element: HTMLElement): boolean {
  if (element.getClientRects().length > 0) return false;
  return getComputedStyle(element).display === "none";
}

export function usePecaDoRodape(componentLocal: PecaDoRodape): RefObject<HTMLDivElement | null> {
  const contractLocal = useContext(ContractCtx);
  const ref = useRef<HTMLDivElement | null>(null);
  const [heightMeasurementLocal, setHeightMeasurement] = useState(0);

  useEffect(() => {
    const elementLocal = ref.current;
    if (!elementLocal) return;
    const measure = () => {
      const heightLocal = elementLocal.getBoundingClientRect().height;
      if (heightLocal > 0) {
        setHeightMeasurement(Math.ceil(heightLocal));
        return;
      }
      if (leftOfView(elementLocal)) setHeightMeasurement(0);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(elementLocal);
    return () => observer.disconnect();
  }, []);

  const occupancyLocal4 = ocupacaoDaPeca(componentLocal, heightMeasurementLocal);
  const registerLocal = contractLocal?.registrar;
  useEffect(() => {
    if (!registerLocal) return;
    return registerLocal(componentLocal.dono, occupancyLocal4);
  }, [registerLocal, componentLocal.dono, occupancyLocal4]);

  return ref;
}
