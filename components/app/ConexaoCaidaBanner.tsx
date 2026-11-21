/** A conexão caiu — e você vê isso na tela em que já está. */
"use client";
// Client de propósito, e a razão não é interatividade: a faixa é renderizada
// pelo layout de /app, que é servidor, mas fica DENTRO do `IdiomaProvider`.
import Link from "next/link";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { ROLE_RANK } from "@/lib/auth/types";
import type { ConexaoCaida } from "@/lib/channels/health";

/**
 * `precisaEscanear` muda o texto do botão, não só a cor: reconectar por QR é uma
 * ação concreta ("Escanear"), enquanto um canal em FAILED exige olhar o que …
 */
export function ConexaoCaidaBanner({ caidas }: { caidas: ConexaoCaida[] }) {
  const t = useT();
  const { user, activeOrg } = useAuth();
  if (caidas.length === 0) return null;

  const podeAbrirConexoes = (user.is_platform_admin && !user.support)
    || (activeOrg !== null && ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin);
  const uma = caidas.length === 1 ? caidas[0] : null;
  const precisaEscanear = caidas.some((c) => c.status === "SCAN_QR_CODE");

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-3 border-b border-red-300 bg-red-100/95 px-4 py-2 text-sm text-red-950 backdrop-blur dark:border-red-800/60 dark:bg-red-950/70 dark:text-red-50"
    >
      <div className="flex items-center gap-2">
        <span aria-hidden>🔌</span>
        <span>
          {uma ? (
            <>
              WhatsApp <strong className="font-semibold">{uma.apelido}</strong>{" "}
              {t("is disconnected")}
            </>
          ) : (
            <>
              <strong className="font-semibold">
                {caidas.length} {t("connections")}
              </strong>{" "}
              {t("of WhatsApp are disconnected")}
            </>
          )}
          {` — ${t("no messages come in or go out.")}`}
        </span>
      </div>
      {podeAbrirConexoes ? <Link
        href="/app/connections"
        className="rounded-md border border-red-400 bg-white/70 px-3 py-1 font-medium max-md:inline-flex max-md:min-h-11 max-md:items-center text-red-950 hover:bg-white dark:border-red-700 dark:bg-red-900/40 dark:text-red-50 dark:hover:bg-red-900/70"
      >
        {precisaEscanear ? t("Scan the QR code") : t("View connections")}
      </Link> : <span>{t("Ask an administrator to review the WhatsApp connection.")}</span>}
    </div>
  );
}
