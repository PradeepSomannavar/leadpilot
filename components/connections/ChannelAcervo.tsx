"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

interface Acervo {
  guardar_historico: boolean;
  /** Só na resposta do PATCH: `false` = salvo, mas a sessão não foi reconfigurada agora. */
  aplicado?: boolean;
}

/**
 * A opção por conexão da #999: guardar o acervo do histórico do número.
 *
 * Desligada por padrão: enquanto a rota não respondeu, a tela mostra `false`,
 * que é a decisão do mantenedor. A frase embaixo é a que a issue pediu — o que
 * passa a ficar guardado, e onde. O "onde" não pode citar o transporte pelo
 * nome (doutrina de restrição de canal), então diz "o servidor do canal".
 */
export function ChannelAcervo({ channelId }: { channelId: string }) {
  const t = useT();
  const id = useId();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState(false);
  const query = useQuery({
    queryKey: ["channel-acervo", channelId],
    queryFn: () => apiClient.get<{ data: Acervo }>(`/api/v1/channel-sessions/${channelId}/acervo`),
    refetchOnWindowFocus: false,
  });
  const ligado = query.data?.data.guardar_historico ?? false;

  async function trocar(valor: boolean) {
    setBusy(true);
    setErro(false);
    try {
      const res = await apiClient.patch<{ data: Acervo }>(`/api/v1/channel-sessions/${channelId}/acervo`, { guardar_historico: valor });
      qc.setQueryData(["channel-acervo", channelId], { data: { guardar_historico: valor } });
      toast.success(res.data.aplicado === false
        ? t("Option saved; it applies on the number's next reconnection.")
        : t("History option saved."));
    } catch {
      setErro(true);
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <Switch id={id} checked={ligado} disabled={busy || query.isFetching || query.isError} onCheckedChange={(v) => void trocar(v)} />
        <Label htmlFor={id} className="cursor-pointer text-xs font-normal">
          {t("Keep history from before linking")}
        </Label>
      </div>
      {/* Leitura que falhou não é "desligado": mostrar o default aqui afirmaria um estado que ninguém leu. */}
      {query.isError ? (
        <p role="alert" className="text-[11px] text-destructive">{t("We couldn't read this option.")}</p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {ligado
            ? t("Archive on: the channel server keeps this number's conversations. On a number that was already paired, it keeps them from now on; earlier history (about 1 year) only arrives on a new link. It takes up disk space there and isn't deleted when the CRM anonymizes a contact.")
            : t("Archive off: only new messages come in, as always.")}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">{t("Turning it on or off restarts the connection for a few seconds. Turning it off on an already paired number may delete what the channel has already kept.")}</p>
      {erro && (
        <p role="alert" className="text-[11px] text-destructive">
          {t("We couldn't save this option.")}
        </p>
      )}
    </div>
  );
}
