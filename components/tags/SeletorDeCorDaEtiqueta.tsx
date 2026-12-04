"use client";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ROLE_RANK } from "@/lib/auth/types";
import { NOME_DO_TOM, PALETA_DE_ETIQUETAS } from "@/lib/tags/cor-da-etiqueta";
import { useT } from "@/hooks/i18n/useT";
import { Palette } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

interface Props {
  cor: string | null;
  onChange: (color: string | null) => void;
  tag?: string;
  disabled?: boolean;
  rotulo?: string;
}

export function SeletorDeCorDaEtiqueta({ cor: colorLocal, onChange, tag, disabled, rotulo: label }: Props) {
  const t = useT();
  const { activeOrg } = useAuth();
  const [openLocal, setOpen] = useState(false);

  const canSet =
    !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  if (!canSet) return null;
  const labelOfTrigger = label ?? t("Tag color");

  return (
    <Popover open={openLocal} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-11 w-11 shrink-0 p-0 lg:h-7 lg:w-7"
          disabled={disabled}
          title={labelOfTrigger}
          aria-label={labelOfTrigger}
          aria-expanded={openLocal}
        >
          {colorLocal ? (
            <span
              className="size-3 rounded-full"
              style={{ backgroundColor: colorLocal }}
              aria-hidden
            />
          ) : (
            <Palette size={12} weight="regular" aria-hidden />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto p-3">
        <p className="mb-2 text-xs font-semibold text-text">{labelOfTrigger}</p>
        <div className="flex flex-wrap items-center gap-2">
          {PALETA_DE_ETIQUETAS.map((tone) => (
            <button
              key={tone}
              type="button"
              onClick={() => {
                onChange(tone);
                setOpen(false);
              }}
              aria-pressed={colorLocal === tone}
              aria-label={t(NOME_DO_TOM[tone] ?? tone)}
              title={tone}
              className={cn(
                "size-7 rounded-full border-2 transition-transform",
                colorLocal === tone
                  ? "border-foreground ring-2 ring-ring ring-offset-1 ring-offset-background"
                  : "border-transparent hover:scale-110",
              )}
              style={{ backgroundColor: tone }}
            />
          ))}
          <Button
            type="button"
            size="sm"
            variant={colorLocal === null ? "default" : "outline"}
            aria-pressed={colorLocal === null}
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            {t("No color")}
          </Button>
        </div>
        {tag ? (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t("Preview:")}</span>
            <ChipDeEtiqueta tag={tag} cor={colorLocal ?? undefined} />
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
