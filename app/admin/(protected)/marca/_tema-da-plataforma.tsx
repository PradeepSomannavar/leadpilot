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

/** Select value for "no theme" — never an ID, which is always a UUID. */
const NONE_VALUE = "nenhum";

export type TemaOferecido = {
  readonly instalacaoId: string;
  readonly rotulo: string;
  readonly versao: string;
  readonly paleta: string;
};

/** The `/admin/marca` "Platform theme" card (#3790). */
export function TemaDaPlataforma({
  temas: themes,
  escolhido: chosen,
}: {
  temas: readonly TemaOferecido[];
  escolhido: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [value, setValue] = useState(chosen ?? NONE_VALUE);
  const [isPending, startTransition] = useTransition();

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await updatePlatformTheme(value === NONE_VALUE ? null : value);
      if (result.ok) {
        toast.success(t("Platform theme saved."));
        router.refresh();
        return;
      }
      toast.error(t(result.error));
    });
  }

  return (
    <form onSubmit={save} className="max-w-3xl">
      <Card className="space-y-4 p-6">
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("Platform theme")}</h2>
          <p className="text-sm text-text-muted">
            {t(
              "The palette of surfaces, borders and text for the login, the admin and organizations that haven't chosen a theme. The action color still comes from the Brand.",
            )}
          </p>
        </div>

        {themes.length === 0 ? (
          <p data-testid="tema-da-plataforma-sem-extensoes" className="text-sm text-text-muted">
            {t(
              "No installed extension offers a theme. Install an extension with a theme to be able to choose.",
            )}
          </p>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="tema-da-plataforma-escolha">{t("Theme")}</Label>
            <Select value={value} onValueChange={setValue} disabled={isPending}>
              <SelectTrigger
                id="tema-da-plataforma-escolha"
                className="w-full max-w-80"
                aria-label={t("Platform theme")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>{t("None")}</SelectItem>
                {themes.map((theme) => (
                  <SelectItem key={theme.instalacaoId} value={theme.instalacaoId}>
                    {`${theme.rotulo} v${theme.versao} — ${theme.paleta}`}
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
          <Button type="submit" disabled={isPending || themes.length === 0}>
            {isPending ? t("Saving…") : t("Save theme")}
          </Button>
        </div>
      </Card>
    </form>
  );
}
