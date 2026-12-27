import type { Metadata } from "next";

import { CalendarShowcase } from "./_client";

/** Vitrine do kit visual da Agenda — componentes com dados de mentira. */
export const metadata: Metadata = {
  // Sem o nome do produto: a catraca de marca só encolhe (`tests/unit/branding.test.ts`),
  // e ela está certa — um revendedor que instala com a marca dele teria o NOSSO …
  title: "Calendar visual kit",
  robots: { index: false, follow: false },
};

export default function CalendarShowcasePage() {
  return <CalendarShowcase />;
}
