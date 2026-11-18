"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { ApiSuccess } from "@/lib/api/wrappers";

interface ModeloListado {
  slug: string;
  nome: string;
  origem: "plataforma" | "personalizado" | "empresa";
  secoes: number;
  version: number;
  oculto?: boolean;
}

const ROTULO_DA_ORIGEM: Record<ModeloListado["origem"], string> = {
  plataforma: "Platform's",
  personalizado: "Custom",
  empresa: "Company's",
};

export const CHAVE_DO_MODELO_IMPORTADO = "modelo-importado";

export function ModelosDeProposta() {
  const t = useT();
  const router = useRouter();
  const salvo = useSearchParams().get("salvo");
  const [faixaFechada, setFaixaFechada] = useState(false);
  const [modelos, setModelos] = useState<ModeloListado[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [andamento, setAndamento] = useState<string | null>(null);
  const [nomeNovo, setNomeNovo] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [propostasDesligadas, setPropostasDesligadas] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get<ApiSuccess<ModeloListado[]>>("/api/v1/settings/proposal-templates", { signal: controller.signal })
      .then((res) => !controller.signal.aborted && setModelos(res.data))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        // Com as propostas desligadas na organização, a rota responde 404
        // `not_found` (lib/propostas/porta.ts): a tela mora num local que a
        // empresa não habilitou. Em vez do toast cru e do "Carregando…"
        // infinito, um estado próprio com o caminho para ligar.
        if (e instanceof ApiError && e.code === "not_found") {
          setPropostasDesligadas(true);
          return;
        }
        showApiError(e);
      });
    return () => controller.abort();
  }, [recarga]);

  async function acao(fn: () => Promise<unknown>) {
    setOcupado(true);
    try {
      await fn();
      setRecarga((n) => n + 1);
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  async function importar(file: File) {
    setOcupado(true);
    setMensagem(null);
    setAndamento(t("Reading the file…"));
    const avisoDeIa = setTimeout(
      () => setAndamento(t("The AI is putting the sections together (this can take up to a minute)…")),
      3000,
    );
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/v1/settings/proposal-templates/importar", { method: "POST", body: form, credentials: "same-origin" });
      // O proxy pode cortar a resposta por tempo e devolver corpo que não é
      // JSON: sem esta guarda o `res.json()` lançava e a tela ficava em
      // silêncio, com o botão preso em "ocupado".
      const corpo = (await res.json().catch(() => null)) as {
        data?: { disponivel: boolean; motivo?: string; modelo?: unknown };
        error?: { message: string };
      } | null;
      if (!corpo) {
        setMensagem(t("Reading took too long and was interrupted. Try again; if it happens again, send a smaller file."));
        return;
      }
      if (!res.ok) {
        setMensagem(corpo.error?.message ?? t("I couldn't read this file."));
        return;
      }
      if (!corpo.data?.disponivel) {
        setMensagem(corpo.data?.motivo ?? t("The AI isn't available right now."));
        return;
      }
      if (!corpo.data.modelo) {
        setMensagem(t("The AI couldn't build a template from this file."));
        return;
      }
      try {
        window.sessionStorage.setItem(CHAVE_DO_MODELO_IMPORTADO, JSON.stringify(corpo.data.modelo));
      } catch {
        setMensagem(t("The browser blocked temporary storage; allow it and try again."));
        return;
      }
      router.push("/app/settings/tenant/proposals/modelos/novo");
    } finally {
      clearTimeout(avisoDeIa);
      setAndamento(null);
      setOcupado(false);
    }
  }

  if (propostasDesligadas) {
    return (
      <div className="mx-auto w-full max-w-3xl space-y-3 p-6">
        <h1 className="text-xl font-semibold">{t("Proposal templates")}</h1>
        <p>
          {t("Proposals are turned off for this organization. To edit the templates, turn on proposals in Settings › Proposals and save.")}
        </p>
        <Button asChild variant="outline">
          <Link href="/app/settings/tenant/proposals">{t("Go to Settings › Proposals")}</Link>
        </Button>
      </div>
    );
  }

  if (!modelos) return <div className="p-6">{t("Loading…")}</div>;

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <h1 className="text-xl font-semibold">{t("Proposal templates")}</h1>

      {salvo && !faixaFechada ? (
        <p role="status" className="flex items-center justify-between gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          <span>{t("Template «{nome}» saved.").replace("{nome}", salvo)}</span>
          <button type="button" aria-label={t("Close")} onClick={() => setFaixaFechada(true)} className="rounded-md px-2 py-0.5 hover:bg-green-100">
            ×
          </button>
        </p>
      ) : null}

      <section className="space-y-2 rounded-lg border p-4">
        <h2 className="font-medium">{t("Create from the proposal the company already uses")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Send a PDF, .md or .txt file up to 5 MB. The AI splits it into sections, swaps in fields for whatever changes from one client and project to the next, and you review before saving.")}
        </p>
        <input
          ref={arquivo}
          type="file"
          accept=".pdf,.md,.txt,application/pdf,text/plain,text/markdown"
          aria-label={t("Proposal file")}
          disabled={ocupado}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importar(f);
            e.target.value = "";
          }}
        />
        {ocupado && andamento ? <p role="status" className="text-sm text-muted-foreground">{andamento}</p> : null}
        {mensagem ? <p role="alert" className="text-sm text-red-700">{mensagem}</p> : null}
      </section>

      <section className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="flex-1 space-y-1">
          <span className="text-sm font-medium">{t("New blank template")}</span>
          <Input value={nomeNovo} onChange={(e) => setNomeNovo(e.target.value)} placeholder={t("E.g.: Seasonal rental")} />
        </label>
        <Button
          disabled={ocupado || nomeNovo.trim().length < 2}
          onClick={() =>
            acao(async () => {
              const res = await apiClient.post<ApiSuccess<{ slug: string }>>("/api/v1/settings/proposal-templates", { acao: "novo", nome: nomeNovo.trim() });
              router.push(`/app/settings/tenant/proposals/modelos/${res.data.slug}`);
            })
          }
        >
          {t("Create")}
        </Button>
      </section>

      <ul className="divide-y rounded-lg border">
        {modelos.map((m) => (
          <li key={m.slug} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div>
              <div className="font-medium">{m.nome}</div>
              <div className="text-xs text-muted-foreground">
                {t(ROTULO_DA_ORIGEM[m.origem])} · {m.secoes} {t("sections")}
              </div>
              {m.oculto ? (
                <div className="text-xs text-muted-foreground">
                  {t("Off — doesn't appear for the AI or in the selector")}
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {(m.origem === "plataforma" || m.origem === "personalizado") && (
                <Button size="sm" variant="outline" disabled={ocupado}
                  onClick={() => acao(() =>
                    apiClient.post("/api/v1/settings/proposal-templates", {
                      acao: m.oculto ? "mostrar" : "ocultar",
                      slug: m.slug,
                    }),
                  )}>
                  {m.oculto ? t("Use") : t("Don't use")}
                </Button>
              )}
              {m.origem === "plataforma" ? (
                <Button size="sm" variant="outline" disabled={ocupado}
                  onClick={() => acao(async () => {
                    await apiClient.post("/api/v1/settings/proposal-templates", { acao: "personalizar", base_slug: m.slug });
                    router.push(`/app/settings/tenant/proposals/modelos/${m.slug}`);
                  })}>
                  {t("Customize")}
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/app/settings/tenant/proposals/modelos/${m.slug}`}>{t("Edit")}</Link>
                  </Button>
                  <Button size="sm" variant="ghost" disabled={ocupado}
                    onClick={() => {
                      const pergunta = m.origem === "personalizado"
                        ? t("Go back to the platform template? The company's changes will stop applying to future proposals.")
                        : t("Remove this template? Proposals already sent won't change.");
                      if (window.confirm(pergunta)) void acao(() => apiClient.delete(`/api/v1/settings/proposal-templates/${m.slug}`));
                    }}>
                    {m.origem === "personalizado" ? t("Go back to the platform template") : t("Remove")}
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
