import { notFound } from "next/navigation";

import { loadAuthUser } from "@/lib/auth/server";
import {
  CATALOGO_DA_INSTALACAO,
  type ChaveDaInstalacao,
  type GrupoDaInstalacao,
} from "@/lib/instalacao/catalogo";
import { estadoParaTela, type EstadoParaTela } from "@/lib/instalacao/config";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

import { PainelDeConfiguracao } from "./_form";

export const metadata = { title: "Installation configuration" };
export const dynamic = "force-dynamic";

/** Group order reflects how urgently the installation needs attention, not alphabetical order. */
const GROUP_ORDER: readonly {
  grupo: GrupoDaInstalacao;
  titulo: string;
  resumo: string;
  ponteiro?: { href: string; texto: string };
}[] = [
  {
    grupo: "email",
    titulo: "Email",
    resumo: "Without this the system won't send team invites or password recovery.",
    ponteiro: {
      href: "/admin/email",
      texto: "The email sending service — your own or external — is under Email →",
    },
  },
  {
    grupo: "seguranca",
    titulo: "Security and privacy",
    resumo: "Required contacts and the keys that protect what's stored.",
  },
  {
    grupo: "whatsapp",
    titulo: "WhatsApp",
    resumo: "The passwords that link the system to the program that connects WhatsApp.",
  },
  { grupo: "banco", titulo: "Database", resumo: "Where all your data lives." },
  { grupo: "fila", titulo: "Task queue", resumo: "Controls the pace of sending." },
  {
    grupo: "ia",
    titulo: "Artificial intelligence",
    resumo: "How automated support works.",
    // The AI configuration NEW companies start with (migration 9096) is a
    // `platform_settings` column, written by Optional features — but displayed here …
    ponteiro: {
      href: "/admin/sistema#molde-de-ia",
      texto: "The AI new companies start with is chosen in Optional features →",
    },
  },
];

export interface LinhaDaTela {
  readonly definicao: ChaveDaInstalacao;
  readonly estado: EstadoParaTela;
}

export default async function Page() {
  const user = await loadAuthUser();
  // Local gate intentionally duplicates the `(protected)` layout:
  if (!user?.is_platform_admin) notFound();
  const idioma = normalizarIdioma(user.locale);

  // One database read per key, in parallel. Intentionally uncached — see the
  // header of `lib/instalacao/config.ts`:
  const forThisScreen = CATALOGO_DA_INSTALACAO.filter((d) => (d.telaDona ?? "credenciais") === "credenciais");

  const rows: LinhaDaTela[] = await Promise.all(
    forThisScreen.map(async (definition) => ({
      definicao: definition,
      estado: await estadoParaTela(definition.chave, definition.natureza === "segredo"),
    })),
  );

  const groups = GROUP_ORDER.map((g) => ({
    ...g,
    linhas: rows.filter((l) => l.definicao.grupo === g.grupo),
  })).filter((g) => g.linhas.length > 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {traduzir("Installation configuration", idioma)}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-text-muted">
          {traduzir(
            "What this server needs to know to work. What can be changed here, you change and it takes effect right away — without touching the server.",
            idioma,
          )}
        </p>
      </div>

      <PainelDeConfiguracao grupos={groups} idioma={idioma} />
    </div>
  );
}
