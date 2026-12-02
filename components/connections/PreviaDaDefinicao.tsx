"use client";
import Image from "next/image";

import { contarVariaveis, type BotaoDaDefinicao } from "@/lib/channels/template-conteudo";
import { ArrowBendUpLeft, ArrowSquareOut, Checks, Phone } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

export function PreviaDaDefinicao({
  cabecalho: header,
  midiaUrl: mediaUrl,
  corpo,
  rodape: footer,
  botoes: buttons,
}: {
  cabecalho: string;
  midiaUrl: string;
  corpo: string;
  rodape: string;
  botoes: BotaoDaDefinicao[];
}) {
  const t = useT();
  const empty = !header && !mediaUrl && !corpo && !footer && buttons.length === 0;
  const gaps = corpo ? contarVariaveis(corpo) : 0;
  const faltando = Array.from({ length: gaps }, (_, i) => i + 1).filter(
    (n) => !new RegExp(`\\{\\{\\s*${n}\\s*\\}\\}`).test(corpo),
  );

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium text-muted-foreground">{t("How the client will see it")}</p>

      <div className="rounded-lg bg-muted/60 p-3">
        {empty ? (
          <p className="text-xs italic text-muted-foreground">
            {t("Fill in the text to see the preview.")}
          </p>
        ) : (
          <div className="max-w-full sm:max-w-[22rem]" data-previa-do-modelo>
            <div className="rounded-lg rounded-tl-none bg-background p-2.5 shadow-sm">
              {mediaUrl && (
                <Image
                  src={mediaUrl}
                  alt={t("Header")}
                  width={320}
                  height={180}
                  unoptimized
                  className="mb-2 h-auto w-full rounded-md"
                />
              )}
              {header && <p className="mb-1 break-words text-sm font-semibold">{header}</p>}
              {corpo && <p className="whitespace-pre-wrap break-words text-sm leading-snug">{corpo}</p>}
              {footer && <p className="mt-1 break-words text-[11px] text-muted-foreground">{footer}</p>}
              <p className="mt-1 flex items-center justify-end gap-0.5 text-[10px] text-muted-foreground">
                12:00 <Checks size={12} aria-hidden />
              </p>
            </div>

            {buttons.filter((b) => b.texto.trim()).length > 0 && (
              <div className="mt-1 flex flex-col gap-1">
                {buttons
                  .filter((b) => b.texto.trim())
                  .map((b, i) => {
                    const Icon = b.tipo === "url" ? ArrowSquareOut : b.tipo === "phone_number" ? Phone : ArrowBendUpLeft;
                    return (
                      <span
                        key={i}
                        className="flex items-center justify-center gap-1.5 break-words rounded-lg bg-background px-2 py-2 text-center text-sm font-medium text-primary shadow-sm"
                      >
                        <Icon size={14} aria-hidden />
                        {b.texto}
                      </span>
                    );
                  })}
              </div>
            )}
          </div>
        )}
      </div>

      {faltando.length > 0 && (
        <p className="text-[11px] text-destructive">
          {t("Missing")} {faltando.map((n) => `{{${n}}}`).join(", ")} {t("in the text.")}{" "}
          {t("Numbering is sequential and the platform rejects it when there's a gap.")}
        </p>
      )}
    </div>
  );
}
