"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updatePlatformTheme } from "@/app/actions/settings/updatePlatformTheme";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";

/** O valor do seletor para "nenhum tema" — nunca um id, que sempre é uuid. */
const NENHUM = "nenhum";

export type TemaOferecido = {
  readonly instalacaoId: string;
  readonly rotulo: string;
  readonly versao: string;
  readonly paleta: string;
};

/**
 * O cartão "Tema da plataforma" de `/admin/marca` (#3790).
 *
 * Grava o ID da instalação em `platform_config`, não o CSS: a tela não é um
 * editor de tema, é uma ESCOLHA entre os temas que as extensões já oferecem.
 * Por isso o `<Select>` e não um campo de texto — o que a ação aceita é
 * exatamente o que esta lista mostra.
 *
 * "Nenhum" é uma escolha de primeira classe (apaga a linha), e por isso é o
 * primeiro item: quem não usa tema de extensão precisa poder voltar ao produto
 * de fábrica sem editar banco.
 */
export function TemaDaPlataforma({
  temas,
  escolhido,
}: {
  temas: readonly TemaOferecido[];
  escolhido: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [valor, setValor] = useState(escolhido ?? NENHUM);
  const [isPending, startTransition] = useTransition();

  function salvar(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const resultado = await updatePlatformTheme(valor === NENHUM ? null : valor);
      if (resultado.ok) {
        toast.success(t("Platform theme saved."));
        router.refresh();
        return;
      }
      toast.error(t(resultado.error));
    });
  }

  return (
    <form onSubmit={salvar} className="max-w-3xl">
      <Card className="space-y-4 p-6">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("Platform theme")}</h2>
          <p className="text-sm text-text-muted">
            {t(
              "The palette of surfaces, borders and text for the login, the admin and organizations that haven't chosen a theme. The action color still comes from the Brand.",
            )}
          </p>
        </div>

        {temas.length === 0 ? (
          <p data-testid="tema-da-plataforma-sem-extensoes" className="text-sm text-text-muted">
            {t(
              "No installed extension offers a theme. Install an extension with a theme to be able to choose.",
            )}
          </p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="tema-da-plataforma-escolha">{t("Theme")}</Label>
            <Select value={valor} onValueChange={setValor} disabled={isPending}>
              <SelectTrigger
                id="tema-da-plataforma-escolha"
                className="w-full max-w-80"
                aria-label={t("Platform theme")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NENHUM}>{t("None")}</SelectItem>
                {temas.map((tema) => (
                  <SelectItem key={tema.instalacaoId} value={tema.instalacaoId}>
                    {`${tema.rotulo} v${tema.versao} — ${tema.paleta}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id="tema-da-plataforma-ajuda" className="text-xs text-text-muted">
              {t(
                "Applies to those without their own theme: inside an organization with a chosen theme, its palette is what counts.",
              )}
            </p>
          </div>
        )}

        <div className="flex justify-end">
          <Button type="submit" disabled={isPending || temas.length === 0}>
            {isPending ? t("Saving…") : t("Save theme")}
          </Button>
        </div>
      </Card>
    </form>
  );
}
