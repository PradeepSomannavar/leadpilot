"use client";
import { useCallback, useMemo, useState } from "react";

export function useSelecaoEmLote() {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectAll = useCallback((ids: string[]) => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
  }, []);

  const clear = useCallback(() => setSelected(new Set()), []);

  const isSelected = useCallback((id: string) => selected.has(id), [selected]);

  return useMemo(
    () => ({
      selecionados: selected,
      quantidade: selected.size,
      alternar: toggle,
      selecionarTodos: selectAll,
      limpar: clear,
      ehSelecionado: isSelected,
    }),
    [selected, toggle, selectAll, clear, isSelected],
  );
}
