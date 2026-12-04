"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

export const CHAVE_DAS_SECOES_RECOLHIDAS = "dossie:secoes-recolhidas";

export type IdDeSecao = "contato" | "numeros-do-negocio" | "dados-do-negocio" | "linha-do-tempo";

function save(closed: Set<string>): void {
  try {
    window.localStorage.setItem(CHAVE_DAS_SECOES_RECOLHIDAS, JSON.stringify([...closed]));
  } catch {
    // Storage bloqueado (aba privada, política de cookies): o clique continua
    // valendo nesta sessão; só não sobrevive a um F5.
  }
}

export interface SecoesRecolhiveis {
  fechadas: Set<string>;
  alternar: (id: IdDeSecao) => void;
  abrir: (id: IdDeSecao) => void;
}

export function useSecoesRecolhidas(): SecoesRecolhiveis {
  const [closedLocal, setClosed] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CHAVE_DAS_SECOES_RECOLHIDAS);
      if (saved) setClosed(new Set(JSON.parse(saved) as string[]));
    } catch {
      // Valor corrompido ou storage bloqueado — tudo aberto, que é o padrão.
    }
  }, []);

  const toggle = useCallback((id: IdDeSecao) => {
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      save(next);
      return next;
    });
  }, []);

  const open = useCallback((id: IdDeSecao) => {
    setClosed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      save(next);
      return next;
    });
  }, []);

  return { fechadas: closedLocal, alternar: toggle, abrir: open };
}

interface Props {
  id: IdDeSecao;
  titulo: string;
  recolhida: boolean;
  aoAlternar: (id: IdDeSecao) => void;
  children: ReactNode;
  conteudoRecolhido?: ReactNode;
  className?: string;
}

export function SecaoDoDossie({
  id,
  titulo: title,
  recolhida: collapsed,
  aoAlternar: onToggle,
  children,
  conteudoRecolhido: contentCollapsed,
  className,
}: Props) {
  const hasContentCollapsed = contentCollapsed !== undefined;

  return (
    <section
      data-secao={id}
      data-recolhida={collapsed ? "sim" : "nao"}
      className={cn("border-b border-border py-3", className)}
    >
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-muted">
        <button
          type="button"
          onClick={() => onToggle(id)}
          aria-expanded={!collapsed}
          className="flex w-full items-center gap-2 text-left hover:text-text"
        >
          <span>{title}</span>
          <span aria-hidden className="ml-auto text-[10px]">
            {collapsed ? "+" : "−"}
          </span>
        </button>
      </h3>
      <div hidden={collapsed && !hasContentCollapsed}>
        {collapsed && hasContentCollapsed ? contentCollapsed : children}
      </div>
    </section>
  );
}
