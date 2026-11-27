"use client";
/**
 * The notice explaining, on the AGENT SCREEN, why the published AI does not respond
 * (#3976).
 */
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { Info } from "@/lib/ui/icons";
import type { AvisoDoModoDeTeste as Aviso } from "@/lib/ai/elegibilidade/aviso-do-modo-de-teste";

/** Where test numbers are registered — the same channel card in Connections. */
export const DESTINO_DO_ACESSO_DA_IA = "/app/connections";

export function AvisoDoModoDeTeste({
  aviso: notice,
  podeConfigurar: canConfigure,
  notaDoSandbox = false,
}: {
  aviso: Aviso;
/** `false` = no permission to edit the channel: reason without a link that returns 403. */
  podeConfigurar: boolean;
/** On the Test tab, notes that the screen's test does not go through the channel. */
  notaDoSandbox?: boolean;
}) {
  const t = useT();
  if (notice.tipo === "nenhum") return null;

  const motivo =
    notice.tipo === "lista_vazia"
      ? t(
          "No number authorized on this channel: the AI doesn't answer anyone. Add the number of whoever will test so it receives the automatic replies.",
        )
      : t(
          "The number {numero} isn't on this channel's test list: the AI doesn't answer it. Add it to receive the automatic replies.",
        ).replace("{numero}", () => notice.numero);

  return (
    <div
      data-testid="aviso-modo-de-teste"
      role="status"
      className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs"
    >
      <Info className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <div className="space-y-1">
        <p className="font-medium text-amber-700 dark:text-amber-400">
          {t("This number is in test mode")}
        </p>
        <p className="text-muted-foreground">{motivo}</p>
        {notaDoSandbox ? (
          <p className="text-muted-foreground">
            {t("The test here doesn't go through the channel: on real WhatsApp, the AI wouldn't answer this number.")}
          </p>
        ) : null}
        {canConfigure ? (
          <p>
            <Link
              href={DESTINO_DO_ACESSO_DA_IA}
              className="font-medium text-foreground underline underline-offset-4"
            >
              {t("Configure AI access")}
            </Link>
          </p>
        ) : (
          <p className="text-muted-foreground">
            {t("Ask an administrator to add the test number on this channel's card in Connections.")}
          </p>
        )}
      </div>
    </div>
  );
}
