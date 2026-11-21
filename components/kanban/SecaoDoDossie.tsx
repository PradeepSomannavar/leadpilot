"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A seção RECOLHÍVEL do dossiê e o estado lembrado dela (issue #3181). */
export const CHAVE_DAS_SECOES_RECOLHIDAS = "dossie:secoes-recolhidas";

/**
 * As seções recolhíveis do dossiê. As três do autor (#3181) e, depois delas, a
 * seção dos números do cliente (#3669), que só existe quando há relacionado. …
 */
export type IdDeSecao = "contato" | "numeros-do-negocio" | "dados-do-negocio" | "linha-do-tempo";

function gravar(fechadas: Set<string>): void {
  try {
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify([...fechadas]));
  } catch {
    // Storage bloqueado (aba privada, política de cookies): o clique continua
    // valendo nesta sessão; só não sobrevive a um F5.
  }
}

export interface SecoesRecolhiveis {
  fechadas: Set<string>;
  alternar: (id: IdDeSecao) => void;
  /** Abre a seção sem fechar nenhuma — ver o atalho "Editar campos". */
  abrir: (id: IdDeSecao) => void;
}

export function useSecoesRecolhidas(): SecoesRecolhiveis {
  const [fechadas, setFechadas] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    try {
      const salvo = window.localStorage.getItem(CHAVE_DAS_SECOES_RECOLHIDAS);
      if (salvo) setFechadas(new Set(JSON.parse(salvo) as string[]));
    } catch {
      // Valor corrompido ou storage bloqueado — tudo aberto, que é o padrão.
    }
  }, []);

  const alternar = useCallback((id: IdDeSecao) => {
    setFechadas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      gravar(next);
      return next;
    });
  }, []);

  /**
   * O atalho "Editar campos" rola até a seção dos campos. Se ela estiver
   * fechada, rolar até um título mostra um destino vazio:
   */
  const abrir = useCallback((id: IdDeSecao) => {
    setFechadas((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      gravar(next);
      return next;
    });
  }, []);

  return { fechadas, alternar, abrir };
}

interface Props {
  id: IdDeSecao;
  /**
   * O título JÁ traduzido — quem chama é que escreve `t("Contato")`, com o
   * literal na mão:
   */
  titulo: string;
  recolhida: boolean;
  aoAlternar: (id: IdDeSecao) => void;
  children: ReactNode;
  /** O que mostrar RECOLHIDA, quando mostrar nada não serve. */
  conteudoRecolhido?: ReactNode;
  className?: string;
}

export function SecaoDoDossie({
  id,
  titulo,
  recolhida,
  aoAlternar,
  children,
  conteudoRecolhido,
  className,
}: Props) {
  const temConteudoRecolhido = conteudoRecolhido !== undefined;

  return (
    <section
      // Os três estados que um teste de tela precisa medir: QUAL seção, em que
      // ORDEM, e aberta ou fechada — sem depender de classe de estilo.
      data-secao={id}
      data-recolhida={recolhida ? "sim" : "nao"}
      className={cn("border-b border-border py-3", className)}
    >
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-muted">
        <button
          type="button"
          onClick={() => aoAlternar(id)}
          aria-expanded={!recolhida}
          className="flex w-full items-center gap-2 text-left hover:text-text"
        >
          <span>{titulo}</span>
          {/* Mesmo sinal da timeline: `+` fechado, `−` aberto. O `aria-expanded`
              é quem fala a verdade para quem não vê o sinal. */}
          <span aria-hidden className="ml-auto text-[10px]">
            {recolhida ? "+" : "−"}
          </span>
        </button>
      </h3>
      <div hidden={recolhida && !temConteudoRecolhido}>
        {recolhida && temConteudoRecolhido ? conteudoRecolhido : children}
      </div>
    </section>
  );
}
