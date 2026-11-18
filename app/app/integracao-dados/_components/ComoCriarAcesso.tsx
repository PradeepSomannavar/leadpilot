"use client";

import { useT } from "@/hooks/i18n/useT";
import { Info } from "@/lib/ui/icons";
import { SQL_MYSQL_CRIAR_E_LIBERAR_VIEW, SQL_MYSQL_CRIAR_USUARIO } from "@/lib/external-db/guia-de-acesso";

/**
 * Guia rápido, em linguagem de quem NÃO programa, dentro da janela de conexão: a
 * explicação precisa estar onde a função é usada (padrão do ComoUsar). Só MySQL —
 * os comandos foram medidos num MySQL 8; para PostgreSQL não há comando medido e
 * o guia não aparece.
 */
export function ComoCriarAcesso({ motor }: { motor: "postgres" | "mysql" }) {
  const t = useT();
  if (motor !== "mysql") return null;

  return (
    <details className="group rounded-md border border-border bg-surface p-4" data-testid="como-criar-acesso">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
        <Info size={16} aria-hidden className="text-accent" />
        {t("How to create read-only access (quick guide)")}
      </summary>
      <div className="mt-3 space-y-3 text-sm text-text-muted">
        <p>
          {t(
            "Whoever manages the customer's database runs these commands on it. The CRM only needs access that reads what you want to show the assistant, and nothing more.",
          )}
        </p>
        <ol className="list-decimal space-y-3 pl-5">
          <li>
            <p>{t("Create a new user. Replace the password with a strong one that you don't use anywhere else.")}</p>
            <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-surface p-3 text-xs text-text select-all">
              {SQL_MYSQL_CRIAR_USUARIO}
            </pre>
            <p className="mt-1 text-xs">
              {t("If you know the CRM server's address (IP), replace the % with it: that way only that server can connect.")}
            </p>
          </li>
          <li>
            <p>
              {t(
                "Create a view (a virtual table) with only the columns the assistant can see, and allow only that. Replace the names in CAPITALS with the ones in your database.",
              )}
            </p>
            <pre className="mt-2 overflow-x-auto rounded-md border border-border bg-surface p-3 text-xs text-text select-all">
              {SQL_MYSQL_CRIAR_E_LIBERAR_VIEW}
            </pre>
            <p className="mt-1 text-xs">
              {t("Don't allow the whole database: that's how tables like the passwords one stay out.")}
            </p>
          </li>
          <li>
            <p>
              {t(
                "Come back here, connect with that user, click Test and, on the created connection, check the view in «What the assistant can see».",
              )}
            </p>
          </li>
        </ol>
      </div>
    </details>
  );
}
