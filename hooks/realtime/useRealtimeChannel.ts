"use client";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createClient, prepareRealtimeAuthentication } from "@/lib/supabase/browser";
import type { RealtimeChannel } from "@supabase/supabase-js";

export type RealtimeStatus =
  | "connecting"
  | "subscribed"
  | "channel_error"
  | "timed_out"
  | "closed";

export interface UseRealtimeChannelOpts {
  name: string;
  postgresChanges?: {
    event: "INSERT" | "UPDATE" | "DELETE" | "*";
    schema?: string;
    table: string;
    filter?: string;
  };
  broadcast?: { event: string };
  onChange: (payload: unknown) => void;
  enabled?: boolean;
}

/** ONDE MORA A AUTENTICAÇÃO DESTE CANAL — não é aqui, e isso é o conserto. */
export function useRealtimeChannel(opts: UseRealtimeChannelOpts): {
  status: RealtimeStatus;
  /** Instante da última entrega deste canal (`.current` é null se nunca entregou). */
  ultimaEntrega: RefObject<number | null>;
} {
  const { name, postgresChanges, broadcast, onChange, enabled = true } = opts;

  // ref makes onChange identity-stable so changing handler doesn't re-subscribe
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  /** QUANDO este canal entregou algo pela última vez. */
  const ultimaEntrega = useRef<number | null>(null);

  const [status, setStatus] = useState<RealtimeStatus>(enabled ? "connecting" : "closed");

  // React 19 strict mode mounts effects twice in dev. If two consumers ever
  // share the same logical channel name (or the same component re-mounts) …
  const instanceId = useId();

  useEffect(() => {
    if (!enabled) {
      setStatus("closed");
      return;
    }
    const supabase = createClient();
    const channelName = `${name}::${instanceId}`;

    const handler = (payload: unknown) => {
      // Carimba ANTES de entregar: se o consumidor lançar, a entrega ainda
      // aconteceu — e o refetch de segurança precisa saber disso para não …
      ultimaEntrega.current = Date.now();
      onChangeRef.current(payload);
    };

    // `active` guarda o canal VIGENTE. Cada tentativa cria um objeto novo, e a
    // comparação `active !== novo` nos callbacks descarta o que sobrou de uma …
    let active: RealtimeChannel | null = null;
    let cancelado = false;
    let tentativas = 0;
    let retomada: ReturnType<typeof setTimeout> | null = null;
    setStatus("connecting");

    /** Monta o canal do zero e assina. */
    const agendarRetomada = () => {
      if (cancelado) return;
      const espera = Math.min(30_000, 1_000 * 2 ** tentativas);
      tentativas++;
      if (retomada) clearTimeout(retomada);
      retomada = setTimeout(() => {
        if (cancelado) return;
        // `active` é SOLTO antes de remover, e a ordem é o conserto.
        const velho = active;
        active = null;
        if (velho) supabase.removeChannel(velho);
        montar();
      }, espera);
    };
    const montar = async () => {
      if (cancelado) return;
      try {
        await prepareRealtimeAuthentication();
      } catch {
        if (cancelado) return;
        setStatus("channel_error");
        agendarRetomada();
        return;
      }
      if (cancelado) return;

      let novo: RealtimeChannel = supabase.channel(`${channelName}#${tentativas}`);
      if (postgresChanges) {
        novo = novo.on(
          "postgres_changes",
          {
            event: postgresChanges.event,
            schema: postgresChanges.schema ?? "public",
            table: postgresChanges.table,
            ...(postgresChanges.filter ? { filter: postgresChanges.filter } : {}),
          },
          handler,
        );
      }
      if (broadcast) novo = novo.on("broadcast", { event: broadcast.event }, handler);
      active = novo;

      // Bootstrap concluído antes do primeiro join; a callback do client mantém
      // a renovação. Nenhum canal anônimo nasce enquanto o token está em voo.
      novo.subscribe((s) => {
        if (cancelado || active !== novo) return;
        // s is one of "SUBSCRIBED" | "CHANNEL_ERROR" | "TIMED_OUT" | "CLOSED"
        const map: Record<string, RealtimeStatus> = {
          SUBSCRIBED: "subscribed",
          CHANNEL_ERROR: "channel_error",
          TIMED_OUT: "timed_out",
          CLOSED: "closed",
        };
        setStatus(map[s] ?? "connecting");

        if (s === "SUBSCRIBED") {
          // Voltou depois de ter caído. O que aconteceu enquanto ele estava
          // morto NÃO vai chegar — o Realtime não guarda nada para entregar …
          if (tentativas > 0) {
            tentativas = 0;
            handler({ tipo: "reassinado" });
          }
          return;
        }

        if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          // Antes daqui não havia NADA: o estado era anotado e o canal ficava
          // morto até a pessoa recarregar a página.
          agendarRetomada();
        }
      });
    };

    montar();

    return () => {
      cancelado = true;
      if (retomada) clearTimeout(retomada);
      if (active) {
        supabase.removeChannel(active);
        active = null;
      }
    };
    // intentionally omit onChange (ref); only re-subscribe when channel topology changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, enabled, instanceId, postgresChanges?.event, postgresChanges?.table, postgresChanges?.filter, postgresChanges?.schema, broadcast?.event]);

  return { status, ultimaEntrega };
}
