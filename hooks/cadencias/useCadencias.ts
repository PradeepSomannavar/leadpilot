"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";

import type { Cadencia, ConfiguracaoDaCadencia, Passo, StatusDaCadencia } from "@/lib/cadencias/tipos";

interface ApiRow {
  id: string;
  name: string;
  status: StatusDaCadencia;
  configuracao: ConfiguracaoDaCadencia;
  passos?: Passo[];
  versao: number;
  created_at: string;
  updated_at: string;
}

function rowToCadence(row: ApiRow): Cadencia {
  return {
    id: row.id,
    nome: row.name,
    status: row.status,
    configuracao: row.configuracao,
    passos: row.passos ?? [],
    criadaEm: row.created_at,
    atualizadaEm: row.updated_at,
  };
}

async function extractError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    return body.error?.message ?? `Falha (${res.status}).`;
  } catch {
    return `Falha (${res.status}).`;
  }
}

export function useCadencias() {
  const [list, setList] = useState<Cadencia[]>([]);
  const [error, setError] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch("/api/v1/cadencias");
        if (!res.ok) throw new Error();
        const { data, meta } = (await res.json()) as { data: ApiRow[]; meta: { cursor: string | null } };
        if (live) { setList(data.map(rowToCadence)); setCursor(meta.cursor); setError(false); setLoadMoreError(false); }
      } catch { if (live) setError(true); } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [reload]);

  const create = useCallback(async (name: string, tagOfSegment: string): Promise<Cadencia> => {
    const res = await fetch("/api/v1/cadencias", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, tagDoSegmento: tagOfSegment }),
    });
    if (!res.ok) throw new Error(await extractError(res));
    const { data } = (await res.json()) as { data: ApiRow };
    const newValue = rowToCadence(data);
    setList((current) => [newValue, ...current]);
    return newValue;
  }, []);

  const remove = useCallback(async (id: string) => {
    const res = await fetch(`/api/v1/cadencias/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error(await extractError(res));
    setList((current) => current.filter((c) => c.id !== id));
  }, []);

  const loadMore = async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/v1/cadencias?cursor=${encodeURIComponent(cursor)}`);
      if (!res.ok) throw new Error();
      const body = await res.json() as { data: ApiRow[]; meta: { cursor: string | null } };
      setList((current) => [...current, ...body.data.map(rowToCadence).filter((c) => !current.some((a) => a.id === c.id))]);
      setCursor(body.meta.cursor); setLoadMoreError(false);
    } catch { setLoadMoreError(true); }
    finally { setLoadingMore(false); }
  };
  const reloadLocal = () => { setLoading(true); setError(false); setReload((n) => n + 1); };
  return { lista: list, criar: create, excluir: remove, carregando: loading, erro: error, recarregar: reloadLocal, carregarMais: loadMore, temMais: cursor !== null, carregandoMais: loadingMore, erroMais: loadMoreError };
}

const DEBOUNCE_WAIT_MS = 700;

export function useCadencia(id: string) {
  const t = useT();
  const [cadence, setCadence] = useState<Cadencia | null>(null);
  const [loading, setLoading] = useState(true);
  const current = useRef<Cadencia | null>(null);
  const [changingStatus, setChangingStatus] = useState(false);
  const transition = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<{ name?: string; configuracao?: ConfiguracaoDaCadencia; passos?: Passo[] }>({});
  const revisions = useRef<Record<string, number>>({});
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const store = useCallback(async (body: object): Promise<ApiRow | null> => {
    try {
      const res = await fetch(`/api/v1/cadencias/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) { toast.error(await extractError(res)); return null; }
      const response = await res.json() as { data: ApiRow };
      return response.data;
    } catch { toast.error(t("We couldn't save the sequence. Your changes are still on this screen.")); return null; }
  }, [id, t]);
  const unload = useCallback((): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    const body = pending.current;
    const bodyRevisions = { ...revisions.current };
    pending.current = {};
    if (Object.keys(body).length === 0) return queue.current;
    queue.current = queue.current.then(async () => {
      const saved = Boolean(await store(body));
      if (!saved) {
        const restore = Object.fromEntries(Object.entries(body).filter(([key]) => revisions.current[key] === bodyRevisions[key]));
        pending.current = { ...restore, ...pending.current };
      }
      return saved;
    });
    return queue.current;
  }, [store]);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const res = await fetch(`/api/v1/cadencias/${id}`);
        if (!res.ok) throw new Error();
        const { data } = await res.json() as { data: ApiRow };
        if (live) { current.current = rowToCadence(data); setCadence(current.current); }
      } catch { if (live) toast.error(t("We couldn't load the sequence.")); }
      finally { if (live) setLoading(false); }
    })();
    return () => { live = false; void unload(); };
  }, [id, unload, t]);
  const save = useCallback(async (newValue: Cadencia): Promise<boolean> => {
    const previous = current.current;
    if (!previous) return false;
    if (transition.current) return false;
    if (newValue.status !== previous.status) {
      transition.current = true; setChangingStatus(true);
      try {
        if (previous.status === "ativa" && newValue.status === "pausada") {
          if (timer.current) clearTimeout(timer.current);
          await queue.current;
          pending.current = {};
        } else if (!(await unload())) return false;
        const confirmed = await store({ status: newValue.status });
        if (!confirmed) return false;
        current.current = rowToCadence(confirmed); setCadence(current.current);
        return true;
      } finally { transition.current = false; setChangingStatus(false); }
    }
    if (previous.status === "ativa") return false;
    current.current = newValue; setCadence(newValue);
    const changes = {
      ...(newValue.nome !== previous.nome ? { name: newValue.nome } : {}),
      ...(newValue.configuracao !== previous.configuracao ? { configuracao: newValue.configuracao } : {}),
      ...(newValue.passos !== previous.passos ? { passos: newValue.passos } : {}),
    };
    for (const key of Object.keys(changes)) revisions.current[key] = (revisions.current[key] ?? 0) + 1;
    pending.current = { ...pending.current, ...changes };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void unload(); }, DEBOUNCE_WAIT_MS);
    return true;
  }, [unload, store]);
  return { cadencia: cadence, salvar: save, carregando: loading, mudandoStatus: changingStatus };
}
