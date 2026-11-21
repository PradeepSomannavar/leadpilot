"use client";
import { useCallback, useEffect, useRef, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { normalizarCep, type CepConsultado } from "@/lib/contacts/endereco-por-cep";

/** O que a consulta de CEP está fazendo AGORA (#3494). */
export type EstadoDaConsultaDeCep =
  "parado" | "buscando" | "preenchido" | "invalido" | "nao_encontrado" | "falhou";

/** Consulta o CEP sob demanda, uma vez por saída do campo. */
export function usePreenchimentoPorCep(): {
  estado: EstadoDaConsultaDeCep;
  buscar: (cepBruto: string) => Promise<CepConsultado | null>;
  cancelar: () => void;
} {
  const [estado, setEstado] = useState<EstadoDaConsultaDeCep>("parado");
  const consultaVigente = useRef(0);

  useEffect(
    () => () => {
      consultaVigente.current += 1;
    },
    [],
  );

  const cancelar = useCallback(() => {
    consultaVigente.current += 1;
    setEstado("parado");
  }, []);

  const buscar = useCallback(async (cepBruto: string): Promise<CepConsultado | null> => {
    consultaVigente.current += 1;
    const estaConsulta = consultaVigente.current;
    const cep = normalizarCep(cepBruto);
    if (!cep) {
      setEstado("invalido");
      return null;
    }

    setEstado("buscando");
    try {
      const resposta = await apiClient.get<{ data: CepConsultado }>(
        `/api/v1/contacts/cep?cep=${cep}`,
      );
      if (estaConsulta !== consultaVigente.current) return null;
      setEstado("preenchido");
      return resposta.data;
    } catch (err) {
      if (estaConsulta !== consultaVigente.current) return null;
      if (err instanceof ApiError) {
        if (err.code === "cep_nao_encontrado") {
          setEstado("nao_encontrado");
          return null;
        }
        if (err.status === 422) {
          setEstado("invalido");
          return null;
        }
      }
      setEstado("falhou");
      return null;
    }
  }, []);

  return { estado, buscar, cancelar };
}
