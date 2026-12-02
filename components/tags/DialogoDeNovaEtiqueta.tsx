"use client";
import { useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { NOME_DO_TOM, PALETA_DE_ETIQUETAS } from "@/lib/tags/cor-da-etiqueta";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";

interface Props {
  tag: string;
  corInicial: string | null;
  onFechar: () => void;
  onConfirmar: (color: string | null) => void;
  disabled?: boolean;
}

export function DialogoDeNovaEtiqueta({
  tag,
  corInicial: colorInitial,
  onFechar: onClose,
  onConfirmar: onConfirm,
  disabled,
}: Props) {
  const t = useT();
  const [tone, setTone] = useState<string | null>(colorInitial);

  return (
    <Dialog
      open
      onOpenChange={(openLocal) => {
        if (!openLocal) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Add tag")}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t("Preview:")}</span>
            <ChipDeEtiqueta tag={tag} cor={tone} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {PALETA_DE_ETIQUETAS.map((toneOfPalette) => (
              <button
                key={toneOfPalette}
                type="button"
                onClick={() => setTone(toneOfPalette)}
                disabled={disabled}
                aria-pressed={tone === toneOfPalette}
                aria-label={t(NOME_DO_TOM[toneOfPalette] ?? toneOfPalette)}
                title={toneOfPalette}
                className={cn(
                  "size-7 rounded-full border-2 transition-transform disabled:opacity-50",
                  tone === toneOfPalette
                    ? "border-foreground ring-2 ring-ring ring-offset-1 ring-offset-background"
                    : "border-transparent hover:scale-110",
                )}
                style={{ backgroundColor: toneOfPalette }}
              />
            ))}
            <Button
              type="button"
              size="sm"
              variant={tone === null ? "default" : "outline"}
              aria-pressed={tone === null}
              disabled={disabled}
              onClick={() => setTone(null)}
            >
              {t("No color")}
            </Button>
          </div>
        </div>

        <DialogFooter className="pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose} disabled={disabled}>
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => onConfirm(tone)}
            disabled={disabled}
            aria-label={t("Add tag")}
          >
            {t("Add tag")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
