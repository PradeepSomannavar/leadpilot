"use client";
import { useCallback, useEffect, useRef, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { normalizarCep, type CepConsultado } from "@/lib/contacts/endereco-por-cep";

export type EstadoDaConsultaDeCep =
  "parado" | "buscando" | "preenchido" | "invalido" | "nao_encontrado" | "falhou";

export function usePreenchimentoPorCep(): {
  estado: EstadoDaConsultaDeCep;
  buscar: (rawCep: string) => Promise<CepConsultado | null>;
  cancelar: () => void;
} {
  const [state, setState] = useState<EstadoDaConsultaDeCep>("parado");
  const currentQuery = useRef(0);

  useEffect(
    () => () => {
      currentQuery.current += 1;
    },
    [],
  );

  const cancel = useCallback(() => {
    currentQuery.current += 1;
    setState("parado");
  }, []);

  const search = useCallback(async (rawCep: string): Promise<CepConsultado | null> => {
    currentQuery.current += 1;
    const thisQuery = currentQuery.current;
    const cep = normalizarCep(rawCep);
    if (!cep) {
      setState("invalido");
      return null;
    }

    setState("buscando");
    try {
      const response = await apiClient.get<{ data: CepConsultado }>(
        `/api/v1/contacts/cep?cep=${cep}`,
      );
      if (thisQuery !== currentQuery.current) return null;
      setState("preenchido");
      return response.data;
    } catch (err) {
      if (thisQuery !== currentQuery.current) return null;
      if (err instanceof ApiError) {
        if (err.code === "cep_nao_encontrado") {
          setState("nao_encontrado");
          return null;
        }
        if (err.status === 422) {
          setState("invalido");
          return null;
        }
      }
      setState("falhou");
      return null;
    }
  }, []);

  return { estado: state, buscar: search, cancelar: cancel };
}
