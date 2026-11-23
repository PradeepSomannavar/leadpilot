"use client";

import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import { ajudaDoPapel } from "@/lib/ajuda/papel";

/** "O QUE O SEU PAPEL PODE FAZER" (issue #3567, fatia F2). */
export function BlocoDoPapel({
  papel: role,
  destinos: destinations,
}: {
  papel: string | null | undefined;
  destinos: readonly { href: string }[];
}) {
  const t = useT();
  const help = ajudaDoPapel(role);
  if (!help) return null;

  const visible = new Set(destinations.map((destination) => destination.href));
  const permissions = help.poderes.filter((item) => visible.has(item.href));

  return (
    <section
      data-testid="ajuda-do-papel"
      aria-labelledby="ajuda-do-papel-titulo"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div>
        <h2
          id="ajuda-do-papel-titulo"
          className="text-sm font-semibold uppercase tracking-wide text-muted-foreground"
        >
          {t("What your role can do")}
        </h2>
        <p className="mt-1 text-sm">{t(help.resumo)}</p>
      </div>

      <ul className="flex flex-col divide-y">
        {permissions.map((item) => (
          <li key={item.href} className="py-1.5">
            <Link
              href={item.href}
              className="text-sm font-medium hover:underline"
              data-testid={`ajuda-papel-${item.href.replace(/\//g, "-")}`}
            >
              {t(item.texto)}
            </Link>
          </li>
        ))}
      </ul>

      {help.limites.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t("What this role doesn't open")}
          </h3>
          <ul className="mt-1 flex flex-col gap-1">
            {help.limites.map((item) => (
              <li key={item.href} data-testid={`ajuda-limite-${item.href.replace(/\//g, "-")}`}>
                <span className="text-sm text-muted-foreground">{t(item.texto)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
