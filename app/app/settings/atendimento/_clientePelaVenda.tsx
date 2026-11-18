"use client";

/**
 * O CONTROLE DA #3644: quem já comprou volta pelo funil de clientes — e, dentro
 * da janela de pós-venda, a conversa não abre negócio nenhum.
 *
 * ⚠️ O TEXTO DIZ O QUE ACONTECE E O QUE NÃO ACONTECE, e não é enfeite: quem liga
 * isto precisa saber, ANTES, que (a) o destino só muda se existir um funil
 * marcado como de clientes — sem ele, o card cai no padrão como sempre; (b) só
 * conta negócio GANHO, e só enquanto não houver outro aberto; (c) a janela de
 * pós-venda NÃO apaga nem fecha nada: ela só deixa de abrir um card novo.
 *
 * Salva no clique (o interruptor) e no botão (a janela), sem formulário em volta:
 * são duas chaves que a leitura do nascimento do lead consulta no ato — nada é
 * reescrito no histórico, ao contrário de `ClientePelaAgenda`, cuja ligação
 * etiqueta a base inteira de uma vez.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirClientePelaVenda } from "@/app/actions/settings/definirClientePelaVenda";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization administrator can change this option.",
  mfa_required: "Confirm your second factor to save this change.",
};

export function ClientePelaVenda({
  ligada,
  posVendaDias,
  idioma,
  podeMudar,
}: {
  ligada: boolean;
  posVendaDias: number;
  idioma: Idioma;
  /** Espelha o `admin` que a action cobra. Cortesia, não autorização. */
  podeMudar: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [janela, setJanela] = useState(String(posVendaDias));
  // O último valor GRAVADO da janela: o interruptor não deve salvar um número
  // que a pessoa digitou e ainda não confirmou.
  const [janelaGravada, setJanelaGravada] = useState(posVendaDias);
  const [isPending, startTransition] = useTransition();

  const janelaInvalida =
    janela.trim() === "" || !/^\d+$/.test(janela.trim()) || Number(janela) > 365;

  function salvar(novoLigado: boolean, novaJanela: number) {
    startTransition(async () => {
      const r = await definirClientePelaVenda({ ligado: novoLigado, posVendaDias: novaJanela });
      if (r.ok) {
        setValor(r.ligado);
        setJanela(String(r.posVendaDias));
        setJanelaGravada(r.posVendaDias);
        toast.success(t("Option saved."));
        router.refresh();
        return;
      }
      setValor(ligada);
      toast.error(t(ERRO[r.error] ?? "I couldn't save right now."));
    });
  }

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="cliente_pela_venda">
            {t("Returning buyers come back through the customer pipeline")}
          </Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "When the contact already has a WON deal and none open, their new conversation is created in the pipeline marked as the customer pipeline, instead of the entry pipeline — which exists to measure who's new. Without a customer pipeline marked, nothing changes destination: the deal is created in the default pipeline, but the timeline says it's a repeat purchase, with the date, pipeline and value of the previous sale. Only won deals count; lost deals don't. It comes off.",
            )}
          </p>
          <p className="max-w-2xl text-xs" data-testid="cliente-pela-venda-estado">
            {valor
              ? t("On: returning buyers no longer land in the acquisition pipeline.")
              : t("Off: the pipeline is still decided only by scheduling, as before.")}
          </p>
          {!podeMudar && (
            <p className="text-xs text-muted-foreground">
              {t("Only an organization administrator can change this option.")}
            </p>
          )}
        </div>
        <Switch
          id="cliente_pela_venda"
          checked={valor}
          disabled={isPending || !podeMudar}
          onCheckedChange={(novo) => {
            setValor(novo);
            salvar(novo, janelaGravada);
          }}
        />
      </div>

      <div className="mt-6 flex flex-col gap-1 border-t pt-4">
        <Label htmlFor="pos_venda_dias">{t("After-sale window (days)")}</Label>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {t(
            "Within this window, a conversation from someone who just bought doesn't open any deal — it's the \"did it arrive okay?\" of the first days. Zero turns the window off and the deal is always created. Nothing that already exists is deleted or closed: the window only decides whether a NEW card is created.",
          )}
        </p>
        <div className="mt-2 flex items-end gap-2">
          <Input
            id="pos_venda_dias"
            className="w-24"
            inputMode="numeric"
            value={janela}
            disabled={isPending || !podeMudar}
            onChange={(e) => setJanela(e.target.value)}
          />
          <Button
            type="button"
            size="sm"
            disabled={isPending || !podeMudar || janelaInvalida || Number(janela) === janelaGravada}
            onClick={() => salvar(valor, Number(janela))}
          >
            {t("Save window")}
          </Button>
        </div>
        <p className="mt-2 text-xs" data-testid="pos-venda-dias-estado">
          {/* Desligada, a janela não vale: `decidirPelaVenda` devolve "sem venda"
              antes de olhar a janela. O texto acompanha o interruptor. */}
          {janelaGravada === 0
            ? t("No window: every return from someone who already bought opens a deal.")
            : !valor
              ? t("Window saved, but with no effect: it only applies with the option above turned on.")
            : `${t("Window active: purchases from the last")} ${janelaGravada} ${t("days don't open a new deal.")}`}
        </p>
        {janelaInvalida && (
          <p className="text-xs text-destructive">
            {t("Use a whole number between 0 and 365.")}
          </p>
        )}
      </div>
    </Card>
  );
}
