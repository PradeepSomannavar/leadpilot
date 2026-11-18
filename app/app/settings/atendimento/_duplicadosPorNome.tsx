"use client";

/**
 * O INTERRUPTOR DA #4138: a tela Contatos › Duplicados também sugere pares pelo
 * NOME, ou mostra só os motivos fortes?
 *
 * Salva no clique — é uma chave só, sem formulário em volta, e nada é resscrito
 * em nenhum sentido: a leitura acontece na varredura, na hora em que a tela de
 * duplicados abre. Por isso não há diálogo de confirmação.
 *
 * ⚠️ O TEXTO DIZ OS DOIS LADOS, e não é enfeite: quem liga precisa saber que a
 * seção "Parecidos — confira" volta e que ela é SUGESTÃO (o nome não prova nada,
 * e nada é fundido sozinho); quem deixa desligado precisa saber o que perde — em
 * base de empresa, o mesmo nome com dois telefones é o único caminho medido.
 */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirDuplicadosPorNome } from "@/app/actions/settings/definirDuplicadosPorNome";
import { Card } from "@/components/ui/card";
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

export function DuplicadosPorNome({
  ligada,
  idioma,
  podeMudar,
}: {
  ligada: boolean;
  idioma: Idioma;
  /** Espelha o `admin` que a action cobra. Cortesia, não autorização. */
  podeMudar: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [valor, setValor] = useState(ligada);
  const [isPending, startTransition] = useTransition();

  function mudar(novo: boolean) {
    setValor(novo);
    startTransition(async () => {
      const r = await definirDuplicadosPorNome(novo);
      if (r.ok) {
        setValor(r.ligado);
        toast.success(t("Option saved."));
        router.refresh();
        return;
      }
      setValor(!novo);
      toast.error(t(ERRO[r.error] ?? "I couldn't save right now."));
    });
  }

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <Label htmlFor="duplicados_por_nome">
            {t("Suggest duplicate contacts by name")}
          </Label>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "When on, the Contacts › Duplicates screen shows the \"Similar — check\" section: records whose NAME is similar enough to be worth checking, with the data side by side. It's a suggestion, not proof: nothing is merged on its own, and merging is still a manager's click. A pair with different tax IDs (CPF) never appears. It comes off because, in a base of individuals, names repeat and the suggestion becomes noise.",
            )}
          </p>
          <p className="max-w-2xl text-xs" data-testid="duplicados-por-nome-estado">
            {valor
              ? t("On: the \"Similar — check\" section appears on the duplicates screen, after the strong reasons.")
              : t("Off: the duplicates screen shows only the strong reasons — phone, email and tax ID (CPF).")}
          </p>
          {!podeMudar && (
            <p className="text-xs text-muted-foreground">
              {t("Only an organization administrator can change this option.")}
            </p>
          )}
        </div>
        <Switch
          id="duplicados_por_nome"
          checked={valor}
          disabled={isPending || !podeMudar}
          onCheckedChange={mudar}
        />
      </div>
    </Card>
  );
}
