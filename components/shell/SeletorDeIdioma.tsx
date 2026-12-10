"use client";
import { useTransition } from "react";
import { toast } from "sonner";

import { changeLanguage } from "@/app/actions/settings/switchLanguage";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/hooks/i18n/useT";
import { useApplyLanguage, useIdioma } from "@/lib/i18n/IdiomaProvider";
import { type Idioma } from "@/lib/i18n/idiomas";
import { VISIBLE_LANGUAGES, visibleLanguageByCode } from "@/lib/i18n/registro";
import { Check } from "@/lib/ui/icons";


export function LanguagePicker() {
  const t = useT();
  const language = useIdioma();
  const inEffect = visibleLanguageByCode(language);
  const apply = useApplyLanguage();
  const [saving, startTransition] = useTransition();

  const choose = (newLocal: Idioma) => {
    if (newLocal === language) return;
    const previous = language;
    apply(newLocal);
    startTransition(async () => {
      const r = await changeLanguage(newLocal);
      if (!r.ok) {
        apply(previous);
        toast.error(t("Couldn't change the language. Try again."));
        return;
      }
      window.location.reload();
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          disabled={saving}
          aria-label={`${t("Language")}: ${inEffect.rotuloCurto} — ${inEffect.nomeNativo}`}
          data-testid="seletor-de-idioma"
        >
          <span className="text-xs font-semibold tabular-nums">
            {inEffect.rotuloCurto}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[180px]">
        {VISIBLE_LANGUAGES.map(({ codigo: code, nomeNativo: nameNative }) => (
          <DropdownMenuItem
            key={code}
            onClick={() => choose(code)}
            data-testid={`idioma-${code}`}
            aria-current={code === language}
          >
            <Check
              size={16}
              className={`mr-2 ${code === language ? "" : "invisible"}`}
              aria-hidden
            />
            {nameNative}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
