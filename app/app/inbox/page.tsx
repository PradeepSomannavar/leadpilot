import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import Link from "next/link";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { InboxLayout } from "@/components/inbox/InboxLayout";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { lerRascunho, type AvisoDeRascunho } from "@/lib/inbox/rascunho-sugerido";
import { carregarModulosDaLateral } from "@/app/actions/inbox/modulosDaLateral";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; rascunho?: string }>;
}) {
  const user = await loadAuthUser();
  if (!user) redirect("/login");
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) {
    const language = user.idioma;
    // The two options the previous message offered — "accept an invitation" and
    // "contact the admin" — do not exist for the person who INSTALLED the system:
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-muted-foreground">
        <p>
          {traduzir(
            "You don't have any active organization. Set up your organization or accept an invite.",
            language,
          )}
        </p>
        <Link className="text-primary underline underline-offset-4" href="/get-started">
          {traduzir("Set up my organization", language)}
        </Link>
      </div>
    );
  }
  const { id, rascunho: draft } = await searchParams;
  // The collapsed contact-panel preference is read HERE, on the server, for the
  // same reason as `sidebar_collapsed` (`app/app/layout.tsx`):
  const panelCollapsed = (await cookies()).get("inbox_painel_recolhido")?.value === "1";
  // THIS PERSON'S SIDEBAR (#3008): which modules and in what order.
  const { modulos: sidebarModules } = await carregarModulosDaLateral();
  // ?rascunho= is the inbox endpoint of issue #1611: the text lives on the
  // server, and the URL carries only the ID.
  let draftNotice: AvisoDeRascunho | null = null;
  if (draft && id) {
    const db = await createClient();
    draftNotice = {
      conversationId: id,
      leitura: await lerRascunho(db, {
        organizationId: activeOrg.orgId,
        conversationId: id,
        draftId: draft,
      }),
    };
  }
  return (
    <InboxLayout
      initialSelectedId={id ?? null}
      rascunho={draftNotice}
      painelRecolhidoInicial={panelCollapsed}
      modulosDaLateral={sidebarModules}
    />
  );
}
