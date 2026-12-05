"use client";

/**
 * AS DUAS LISTAS DE ETIQUETAS DE CONTATO NA TELA DE TAGS — interna (#2353) e da
 * EQUIPE (#3534).
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirTagsDaEquipe } from "@/app/actions/settings/definirTagsDaEquipe";
import { definirTagsDeContatoInterno } from "@/app/actions/settings/definirTagsDeContatoInterno";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  validation_failed: "Check the list: some tag is over the size or the limit.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only a manager or administrator can change this list.",
  mfa_required: "Confirm your second factor to save this change.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

type Variante = "interna" | "equipe";

const TEXTOS: Record<
  Variante,
  { titulo: string; descricao: string; vazio: string; exemplo: string }
> = {
  interna: {
    titulo: "Internal contact tags",
    descricao:
      "A contact marked with one of these tags doesn't become a card in the pipeline and doesn't get AI replies — team, partner, family, supplier. The conversation continues normally in the Inbox, including manual sending. One tag per line.",
    vazio: "Leave blank so no contact counts as internal — the previous behavior.",
    exemplo: "interno\nequipe\nfamilia",
  },
  equipe: {
    titulo: "Team contact tags",
    descricao:
      "A contact marked with one of these tags is still served by the AI, measured by sentiment, and isn't handed to a person or muted because of it — the partner who tests the agent and asks for information at any time. It also doesn't become a card in the pipeline. One tag per line.",
    vazio: "Leave blank so no contact counts as team — the previous behavior.",
    exemplo: "socio\nequipe",
  },
};

export function TagsInternasForm({
  tags,
  idioma,
  variante = "interna",
}: {
  tags: string[];
  idioma: Idioma;
  /** `interna` (padrão, #2353) ou `equipe` (#3534). */
  variante?: Variante;
}) {
  const t = (texto: string) => translate(texto, idioma);
  const router = useRouter();
  const [texto, setTexto] = useState(tags.join("\n"));
  const [isPending, startTransition] = useTransition();
  const textos = TEXTOS[variante];

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    // Uma etiqueta por linha; vírgula também separa, para quem cola uma lista.
    const lista = texto
      .split(/[\n,]/)
      .map((tag) => tag.trim())
      .filter((tag) => tag !== "");
    startTransition(async () => {
      const r =
        variante === "equipe"
          ? await definirTagsDaEquipe({ tags: lista })
          : await definirTagsDeContatoInterno({ tags: lista });
      if (r.ok) {
        // Espelha o que o servidor normalizou (minúscula, sem repetição).
        setTexto(r.tags.join("\n"));
        toast.success(t("List saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO[r.error] ?? "I couldn't save right now."));
    });
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">{t(textos.titulo)}</h3>
          <p className="max-w-2xl text-xs text-muted-foreground">{t(textos.descricao)}</p>
        </div>

        <div className="flex flex-col gap-2">
          <Textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={4}
            placeholder={textos.exemplo}
            aria-label={t(textos.titulo)}
          />
          <p className="text-xs text-muted-foreground">{t(textos.vazio)}</p>
        </div>

        <div>
          <Button type="submit" disabled={isPending}>
            {isPending ? t("Saving…") : t("Save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
