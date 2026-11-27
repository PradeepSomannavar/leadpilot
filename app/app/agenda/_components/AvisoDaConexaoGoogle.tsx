"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Warning, X } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";

/** Read and display the result of connecting to Google Calendar. */

type Outcome = {
  /** `aviso` displays a persistent banner; `nota` displays a temporary toast. */
  formato: "aviso" | "nota";
  titulo: string;
  corpo: string;
  /** Who can resolve it: the person connecting or the installation administrator. */
  acao?: "reconectar" | "falar_com_quem_instalou";
};

const OUTCOMES: Record<string, Outcome> = {
  // ---- the only successful outcome ----
  agenda_conectada: {
    formato: "nota",
    titulo: "Google Calendar connected.",
    corpo: "Appointments already there show up here, and what you book here goes there too.",
  },

  // ---- not an error: the person clicked "Cancel" on the Google screen ----
  // Show a separate message for cancellation.
  conexao_cancelada: {
    formato: "nota",
    titulo: "You canceled the connection.",
    corpo: "Nothing changed. Connect again whenever you want.",
  },

  // ---- installation issues the person cannot resolve on their own ----
  google_nao_configurado: {
    formato: "aviso",
    titulo: "This installation doesn't have the Google connection set up yet",
    corpo:
      "It's nothing you did. Whoever installed the system needs to add the Google credentials — until then, the calendar works normally, it just doesn't sync.",
    acao: "falar_com_quem_instalou",
  },
  cifra_indisponivel: {
    formato: "aviso",
    titulo: "I couldn't securely save the connection",
    corpo:
      "This installation is missing a security key, and without it I'd rather not store your access details. Whoever installed the system can fix this.",
    acao: "falar_com_quem_instalou",
  },

  // ---- transient failures that retrying usually resolves ----
  retorno_nao_verificavel: {
    formato: "aviso",
    titulo: "The connection took too long and expired",
    corpo: "This happens when the page stays open too long. Connecting again fixes it.",
    acao: "reconectar",
  },
  retorno_incompleto: {
    formato: "aviso",
    titulo: "Google returned an incomplete response",
    corpo: "The connection couldn't be completed. Trying again usually fixes it.",
    acao: "reconectar",
  },
  troca_de_codigo_falhou: {
    formato: "aviso",
    titulo: "Google didn't confirm the connection",
    corpo:
      "Authorization was given, but Google didn't return access. Try again; if it happens again, it may be instability on their side.",
    acao: "reconectar",
  },
  conta_indisponivel: {
    formato: "aviso",
    titulo: "I couldn't read the Google account data",
    corpo: "The connection was authorized, but Google didn't say which account it is. Try again.",
    acao: "reconectar",
  },
  /** This 403 does not resolve on its own. */
  google_recusou_o_acesso: {
    formato: "aviso",
    titulo: "Google refused access to the calendar",
    corpo:
      "Authorization worked, but Google denied reading the calendar. It's almost always the Google Calendar API turned off in this installation's Google Cloud project — turn it on in APIs & Services › Library › Google Calendar API and connect again. The exact reason Google returned was recorded in the Audit Log, under the calendar connection failure.",
    acao: "reconectar",
  },
  nao_consegui_guardar: {
    formato: "aviso",
    titulo: "The connection worked, but I couldn't save it",
    corpo:
      "Google authorized it, and the problem was saving it here. Try again — if it happens again, tell whoever looks after the system.",
    acao: "reconectar",
  },

  // ---- the person must reconnect with the permissions checked ----
  permissao_incompleta: {
    formato: "aviso",
    titulo: "Permission to read and write to your calendar is missing",
    corpo:
      "On the Google screen, some permissions were left unchecked. Without them, I can't see your busy times or send appointments. Connect again and keep the boxes checked.",
    acao: "reconectar",
  },
};

/** Fallback for an outcome code this screen does not recognize. */
const UNKNOWN_OUTCOME: Outcome = {
  formato: "aviso",
  titulo: "I couldn't connect your Google Calendar",
  corpo: "The rest of the calendar keeps working normally. Trying again usually fixes it.",
  acao: "reconectar",
};

function readOutcome(params: URLSearchParams | ReturnType<typeof useSearchParams>) {
  const ok = params.get("ok");
  const error = params.get("erro");
  if (!ok && !error) return null;
  const code = ok ?? error!;
  return { chave: code, desfecho: OUTCOMES[code] ?? (ok ? OUTCOMES.agenda_conectada! : UNKNOWN_OUTCOME) };
}

export function AvisoDaConexaoGoogle() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const handled = useRef(false);

  /** Derive state on the first read rather than inside an effect. */
  const [banner, setBanner] = useState<Outcome | null>(() => {
    const result = readOutcome(params);
    return result && result.desfecho.formato === "aviso" ? result.desfecho : null;
  });

  useEffect(() => {
    if (handled.current) return;
    const result = readOutcome(params);
    if (!result) return;
    handled.current = true;
    const { chave: code, desfecho: outcome } = result;

    if (outcome.formato === "aviso") {
      // The banner comes from the initial state; this effect only clears the URL.
    } else {
      // Use `import()` rather than a top-level import: only two of the ten outcomes
      // need a toast, so do not load it every time the calendar opens.
      void import("sonner").then(({ toast }) => {
        // Call `t()` here, not in the catalog: the catalog is module-level data,
        // so translate its fixed labels where they are displayed.
        if (code === "agenda_conectada") toast.success(t(outcome.titulo), { description: t(outcome.corpo) });
        else toast(t(outcome.titulo), { description: t(outcome.corpo) });
      });
    }

    // Clear the query string so reloading does not repeat the notice, as in
    // the existing codebase pattern.
    router.replace("/app/agenda");
  }, [params, router, t]);

  if (!banner) return null;

  return (
    <div
      data-testid="aviso-conexao-google"
      data-acao={banner.acao ?? "nenhuma"}
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-lg border p-3",
        "border-warning/40 bg-warning-bg",
      )}
    >
      <Warning size={18} weight="fill" className="mt-0.5 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text">{t(banner.titulo)}</p>
        <p className="mt-0.5 text-xs leading-4 text-text-muted">{t(banner.corpo)}</p>
      </div>
      {banner.acao === "reconectar" && (
        <Button variant="outline" size="sm" data-testid="reconectar" className="shrink-0">
          {t("Connect again")}
        </Button>
      )}
      <button
        type="button"
        aria-label={t("Close alert")}
        data-testid="fechar-aviso-google"
        onClick={() => setBanner(null)}
        className="shrink-0 rounded-sm p-1 text-text-muted transition-colors hover:bg-surface hover:text-text"
      >
        <X size={14} weight="bold" aria-hidden />
      </button>
    </div>
  );
}

/** Export the codes this screen recognizes so the test can enforce coverage. */
export const CODIGOS_CONHECIDOS = Object.keys(OUTCOMES);
