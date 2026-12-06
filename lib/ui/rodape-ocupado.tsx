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

export const FOOTER_MINIMUM = 24;

export const OCCUPANCY_VARIABLE = "--rodape-ocupado";

export interface FooterElement {
  dono: string;
  distancia: number;
  altura: number;
}

export function elementOccupancy(component: FooterElement, heightMeasurement = 0): number {
  return Math.round(component.distancia + Math.max(component.altura, heightMeasurement));
}

export function footerReservedSpace(occupancies: readonly number[]): number {
  return occupancies.reduce((largest, occupancy) => Math.max(largest, occupancy), 0);
}

export function reservedSpaceStyle(reserva: number): { paddingBottom: string } | undefined {
  if (reserva <= 0) return undefined;
  return {
    paddingBottom: `max(${FOOTER_MINIMUM}px, env(safe-area-inset-bottom, 0px), var(${OCCUPANCY_VARIABLE}, 0px))`,
  };
}

interface ContractOfFooter {
  ocupacao: number;
  registrar: (owner: string, occupancyLocal: number) => () => void;
}

const ContractCtx = createContext<ContractOfFooter | null>(null);

export function FooterOccupancyProvider({ children }: { children: ReactNode }) {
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

  const occupancyLocal3 = useMemo(() => footerReservedSpace(Object.values(occupanciesLocal)), [occupanciesLocal]);

  useEffect(() => {
    document.documentElement.style.setProperty(OCCUPANCY_VARIABLE, `${occupancyLocal3}px`);
  }, [occupancyLocal3]);

  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(OCCUPANCY_VARIABLE);
    },
    [],
  );

  const valueLocal = useMemo(() => ({ ocupacao: occupancyLocal3, registrar: register }), [occupancyLocal3, register]);
  return <ContractCtx.Provider value={valueLocal}>{children}</ContractCtx.Provider>;
}

export function useFooterOccupancy(): number {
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

export function useFooterElement(componentLocal: FooterElement): RefObject<HTMLDivElement | null> {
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

  const occupancyLocal4 = elementOccupancy(componentLocal, heightMeasurementLocal);
  const registerLocal = contractLocal?.registrar;
  useEffect(() => {
    if (!registerLocal) return;
    return registerLocal(componentLocal.dono, occupancyLocal4);
  }, [registerLocal, componentLocal.dono, occupancyLocal4]);

  return ref;
}
