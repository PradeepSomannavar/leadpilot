import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { lerConteudoDoMaterial } from "@/lib/ai/knowledge/conteudo-do-material";
import { TIPO_DE_FONTE_POR_ID } from "@/lib/ai/rag/tipos-de-fonte";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** READ A KNOWLEDGE COLLECTION ITEM. */
export default async function MaterialPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: sourceId } = await params;

  const user = await requireAuth();
  // Local `t` instead of the hook: this is a SERVER component, where the
  // language has already been resolved in `user.idioma`.
  const t = (text: string) => traduzir(text, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");

  if (!(user.is_platform_admin && !user.support) && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) {
    redirect("/403");
  }

  const supabase = await createClient();
  const readResult = await lerConteudoDoMaterial(supabase, { orgId: activeOrg.orgId, sourceId });

  // Another company's material and nonexistent material get the SAME response:
  // returning "not found" for the former does not reveal its existence.
  if (!readResult.ok && readResult.falha === "nao_encontrado") notFound();

  if (!readResult.ok) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
        <BackToKnowledgeBase rotulo={t("Back to the library")} />
        <p className="text-sm text-error-fg" data-testid="material-erro">
          {t("I couldn't read this material right now.")}
        </p>
      </div>
    );
  }

  const knowledgeMaterial = readResult.material;
  const meta = TIPO_DE_FONTE_POR_ID.get(knowledgeMaterial.tipo);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <header className="space-y-2">
        <BackToKnowledgeBase rotulo={t("Back to the library")} />
        <h1 className="text-2xl font-semibold tracking-tight" data-testid="material-nome">
          {knowledgeMaterial.nome}
        </h1>
        <p className="text-sm text-text-muted">{meta ? t(meta.rotulo) : knowledgeMaterial.tipo}</p>
      </header>

      <div className="space-y-4" data-testid="material-conteudo">
        {knowledgeMaterial.itens ? (
          <ul className="space-y-4">
            {knowledgeMaterial.itens.map((item, i) => (
              <li
                key={`${i + 1}-${item.question}`}
                className="rounded-lg border border-border bg-surface p-4"
              >
                <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
                  {t("Question")}
                </p>
                <p className="mt-1 font-medium" data-testid={`material-pergunta-${i}`}>
                  {item.question}
                </p>
                <p className="mt-3 text-xs font-medium tracking-wide text-text-muted uppercase">
                  {t("Reply")}
                </p>
                <p
                  className="mt-1 text-sm break-words whitespace-pre-wrap"
                  data-testid={`material-resposta-${i}`}
                >
                  {item.answer}
                </p>
              </li>
            ))}
          </ul>
        ) : knowledgeMaterial.conteudo ? (
          // Continuous text (uploaded document, pasted text, indexed excerpt):
          <div
            className="rounded-lg border border-border bg-surface p-4 text-sm break-words whitespace-pre-wrap"
            data-testid="material-texto"
          >
            {knowledgeMaterial.conteudo}
          </div>
        ) : null}

        {/* Server-supplied text (unreadable file, material with nothing stored):
            data, not UI copy, so it does not go through t(). */}
        {knowledgeMaterial.motivo ? (
          <p className="text-sm text-text-muted" data-testid="material-motivo">
            {knowledgeMaterial.motivo}
          </p>
        ) : null}

        {knowledgeMaterial.truncado ? (
          <p className="text-xs text-text-muted">
            {t("Showing the first passages of")} {knowledgeMaterial.total}.{" "}
            {t(
              "A screen can't page through a thousand snippets — the rest is in the library, and the agent can reach all of them.",
            )}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Link back to the knowledge base: without it, the material page is a dead end. */
function BackToKnowledgeBase({ rotulo: displayLabel }: { rotulo: string }) {
  return (
    <Link
      href="/app/ai/knowledge/sources"
      className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-foreground focus-visible:underline"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden />
      {displayLabel}
    </Link>
  );
}
