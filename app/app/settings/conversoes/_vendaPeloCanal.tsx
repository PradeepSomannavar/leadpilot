"use client";

/**
 * "Enviar vendas pelo canal da conversa" — desligada por padrão (doc 76, PR #1819).
 * Salva no clique: é uma chave só, sem formulário em volta.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirVendaPeloCanal } from "@/app/actions/settings/definirVendaPeloCanal";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change this connection.",
  mfa_required: "Confirm your second factor to save this change.",
};

export function VendaPeloCanal({
  ligada,
  idioma,
  temCanalQueEnvia = true,
}: {
  ligada: boolean;
  idioma: Idioma;
  /**
   * Alguma conexão da organização devolve a venda pela conversa? `false` só
   * quando a lista de canais foi lida e nenhum serve (QR Code, API oficial
   * direta): sem canal a chave não aciona nada. Se a leitura falhou, quem chama
   * passa `true` — esconder a chave por erro de leitura seria o defeito oposto.
   */
  temCanalQueEnvia?: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirVendaPeloCanal(novo);
      if (r.ok) {
        toast.success(t("Connection saved."));
        router.refresh();
        return;
      }
      setValor(!novo);
      toast.error(t(ERRO[r.error] ?? "I couldn't save right now."));
    });
  }

  // Sem canal que envie e com a chave desligada, não há o que ligar: a tela
  // aponta para o caminho que serve em vez de oferecer uma chave que não faz nada.
  if (!temCanalQueEnvia && !valor) {
    return (
      <Card className="p-6">
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium">{t("Send sales through the conversation channel")}</p>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Unavailable: no channel in this organization can send the sale. This send only exists for WhatsApp connected through a brokered provider. With the number via QR code or the direct official API, the sale goes out through the direct Meta connection (dataset and token), just above.",
            )}
          </p>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="report_via_channel">{t("Send sales through the conversation channel")}</Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "Without a direct connection to Meta, the sale of someone who came from an ad can go through WhatsApp's intermediated channel, when it already links your Meta dataset to the number. The amount, currency, client's phone number and conversation go out to the channel provider. It comes off by default: turn it on only if your privacy policy covers this use.",
            )}
          </p>
        </div>
        <Switch
          id="report_via_channel"
          checked={valor}
          disabled={isPending}
          onCheckedChange={mudar}
        />
      </div>
      {!temCanalQueEnvia && (
        <p
          role="status"
          className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs"
        >
          {t(
            "No channel in this organization can send the sale from here, so nothing goes out while this is on. Use the direct Meta connection, just above, or turn off the switch.",
          )}
        </p>
      )}
    </Card>
  );
}
