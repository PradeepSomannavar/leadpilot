"use client";

/**
 * Botão "Criar no Google": cria a ação de conversão (tipo importação de
 * cliques) na conta da organização e devolve o ID para o campo ao lado.
 *
 * Sem developer token na instalação o botão aparece DESLIGADO com a razão —
 * o ID continua podendo ser colado à mão, que é o caminho de sempre.
 */
import { useTransition } from "react";
import { toast } from "sonner";

import { criarAcaoDeConversaoGoogle } from "@/app/actions/settings/acoesDeConversaoGoogle";
import { Button } from "@/components/ui/button";
import type { CategoriaDeConversao } from "@/lib/conversoes/regras-google";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export function CriarAcaoNoGoogle({
  idioma,
  habilitado,
  nome,
  categoria,
  incluirEmConversoes,
  onCriada,
}: {
  idioma: Idioma;
  habilitado: boolean;
  nome: string;
  categoria: CategoriaDeConversao;
  incluirEmConversoes: boolean;
  onCriada: (id: string, nomeFinal: string) => void;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const [isPending, startTransition] = useTransition();

  function criar() {
    if (!nome.trim()) {
      toast.error(t("Give the conversion a name before creating the action in Google."));
      return;
    }
    startTransition(async () => {
      const r = await criarAcaoDeConversaoGoogle({
        nome,
        categoria,
        incluir_em_conversoes: incluirEmConversoes,
      });
      if (r.ok) {
        onCriada(r.dados.id, r.dados.nome);
        toast.success(`${t("Action created in Google:")} ${r.dados.nome}. ${t("Save the rules.")}`);
        return;
      }
      toast.error(r.detalhe ?? t("We couldn't create the action in Google right now."));
    });
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={criar}
      disabled={!habilitado || isPending}
      title={
        habilitado
          ? t("Creates the conversion action in your Google Ads account")
          : t(
              "Creating directly in Google requires the Google Ads developer token on this installation and the account reconnected. Meanwhile, paste the action ID.",
            )
      }
    >
      {isPending ? t("Creating...") : t("Create in Google")}
    </Button>
  );
}
