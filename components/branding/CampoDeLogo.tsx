"use client";

/** O campo do logo — subir, ver nas DUAS superfícies, e remover. */

import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ajustarLogo } from "@/lib/branding/ajuste-de-logo";
import { melhorFrenteSobre } from "@/lib/branding/contraste";
import { lonaDoNavegador } from "@/lib/branding/lona-do-navegador";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import { useT } from "@/hooks/i18n/useT";

/** A superfície onde o logo de fato aparece, em cada tema. Lida, nunca digitada. */
function superficie(tema: "claro" | "escuro"): string {
  const encontrada = REGUA_DO_PRODUTO[tema].base.find((b) => b.chave === "--color-surface");
  // O `??` não é zelo abstrato: `base` é `readonly {...}[]`, então o compilador
  // não garante que a chave exista.
  return encontrada?.hex ?? REGUA_DO_PRODUTO[tema].base[0]?.hex ?? "#ffffff";
}

const SUPERFICIE_CLARA = superficie("claro");
const SUPERFICIE_ESCURA = superficie("escuro");

export type EscopoDoLogo = "instalacao" | "organizacao";

interface Props {
  readonly escopo: EscopoDoLogo;
  /**
   * O logo que ESTA camada gravou, já como URL pública. `url: null` = esta
   * camada não tem logo próprio — e aí quem aparece é `logoHerdado`.
   */
  readonly logoDaCamada: { readonly url: string | null; readonly escuraUrl?: string | null };
  /**
   * O que o produto mostra quando esta camada não tem nada. `null` = ninguém tem
   * logo, e a interface aparece com o NOME em texto.
   */
  readonly logoHerdado: string | null;
  readonly logoEscuroHerdado?: string | null;
  /** Uma frase dizendo de quem é o logo herdado ("do sistema", "da instalação"). */
  readonly origemDoHerdado: string;
  /** O nome em vigor — vira o `alt` da prévia e o texto do caso sem logo. */
  readonly nomeEmVigor: string;
}

/** Mensagem por código de recusa da rota. */
const ERRO_EM_PORTUGUES: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again to change the logo.",
  forbidden_role: "You don't have permission to change this logo.",
  forbidden_tenant: "No active company in this session.",
  mfa_required: "Confirm the second factor in this session and try again.",
  rate_limited: "Too many changes in a row. Try again in a few minutes.",
};

/** A frase da recusa por teto — a MESMA que a rota responde. */
const RAZAO_DO_TETO =
  "The logo needs to be up to 512 KB. A larger file goes entirely to the browser on every page.";

export function CampoDeLogo({
  escopo,
  logoDaCamada,
  logoHerdado,
  logoEscuroHerdado,
  origemDoHerdado,
  nomeEmVigor,
}: Props) {
  const t = useT();
  const router = useRouter();
  const entrada = useRef<HTMLInputElement>(null);
  const [enviando, setEnviando] = useState(false);
  /** Marcador de HIDRATAÇÃO, lido pelo e2e antes de `setInputFiles`. */
  const hidratado = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [, startTransition] = useTransition();

  /** ⚠️ O LOGO DESTA CAMADA VEM DO SERVIDOR E É ATUALIZADO PELO CORPO DA RESPOSTA. */
  const [logoGravado, setLogoGravado] = useState<string | null>(logoDaCamada.url);
  const [logoEscuroGravado, setLogoEscuroGravado] = useState<string | null>(
    logoDaCamada.escuraUrl ?? null,
  );
  const [ultimoDoServidor, setUltimoDoServidor] = useState(logoDaCamada);
  if (logoDaCamada !== ultimoDoServidor) {
    setUltimoDoServidor(logoDaCamada);
    setLogoGravado(logoDaCamada.url);
    setLogoEscuroGravado(logoDaCamada.escuraUrl ?? null);
  }

  const emVigor = logoGravado ?? logoHerdado;
  const escuroEmVigor = logoEscuroGravado ?? (logoGravado ? null : logoEscuroHerdado);

  /** O `logo_url` que a rota acabou de gravar para ESTA camada. */
  async function logoDaResposta(resposta: Response): Promise<string | null | undefined> {
    const corpo = (await resposta.json().catch(() => null)) as {
      data?: { logo_url?: string | null };
    } | null;
    return corpo?.data?.logo_url;
  }

  /** A mensagem da rota, quando ela souber nomear a recusa. */
  async function razaoDaFalha(resposta: Response): Promise<string> {
    const corpo = (await resposta.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    const codigo = corpo?.error?.code ?? "";
    return t(
      ERRO_EM_PORTUGUES[codigo] ?? corpo?.error?.message ?? "Couldn't change the logo right now.",
    );
  }

  async function enviar(arquivoEscolhido: File, tema: "claro" | "escuro" = "claro") {
    setEnviando(true);
    try {
      /** O AJUSTE, AQUI E ANTES DO `FormData` — e não no servidor. */
      const { arquivo, recusar } = await ajustarLogo(arquivoEscolhido, lonaDoNavegador);
      if (recusar) {
        toast.error(t(RAZAO_DO_TETO));
        return;
      }

      const corpo = new FormData();
      corpo.set("escopo", escopo);
      corpo.set("tema", tema);
      corpo.set("file", arquivo);
      const resposta = await fetch("/api/v1/marca/logo", { method: "POST", body: corpo });
      if (!resposta.ok) {
        toast.error(await razaoDaFalha(resposta));
        return;
      }
      toast.success(t("Logo updated."));
      const gravado = await logoDaResposta(resposta);
      if (gravado !== undefined) {
        if (tema === "escuro") setLogoEscuroGravado(gravado);
        else setLogoGravado(gravado);
      }
      startTransition(() => router.refresh());
    } finally {
      setEnviando(false);
      // Sem isto, escolher o MESMO arquivo de novo (depois de uma falha) não
      // dispara `change` e a tela parece travada.
      if (entrada.current) entrada.current.value = "";
    }
  }

  async function remover(tema: "claro" | "escuro" = "claro") {
    setEnviando(true);
    try {
      const resposta = await fetch(`/api/v1/marca/logo?escopo=${escopo}&tema=${tema}`, {
        method: "DELETE",
      });
      if (!resposta.ok) {
        toast.error(await razaoDaFalha(resposta));
        return;
      }
      toast.success(t("Logo removed."));
      // A rota devolve `logo_url: null` — "esta camada ficou sem logo próprio" —,
      // e é isso que faz a prévia cair no herdado sem esperar o refresh.
      const gravado = await logoDaResposta(resposta);
      if (gravado !== undefined) {
        if (tema === "escuro") setLogoEscuroGravado(gravado);
        else setLogoGravado(gravado);
      }
      startTransition(() => router.refresh());
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div
      className="space-y-4"
      data-campo-de-logo={escopo}
      data-hidratado={hidratado ? "" : undefined}
    >
      <div className="space-y-2">
        <Label htmlFor={`logo-${escopo}`}>{t("Logo")}</Label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={entrada}
            id={`logo-${escopo}`}
            type="file"
            // `image/png,image/jpeg` FILTRA o seletor de arquivos, não decide
            // nada: quem decide é o farejador de bytes do servidor.
            accept="image/png,image/jpeg"
            disabled={enviando}
            onChange={(e) => {
              const arquivo = e.target.files?.[0];
              if (arquivo) void enviar(arquivo);
            }}
            className="max-w-xs text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-sm"
          />
          {logoGravado ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void remover()}
              disabled={enviando}
            >
              {t("Remove")}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-text-muted">
          {t("PNG or JPG, up to")} {Math.round(TAMANHO_MAXIMO_DO_LOGO / 1024)}{" "}
          {t(
            "KB. Prefer a transparent background. SVG is not accepted: it can run code when opened directly from the image's address.",
          )}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`logo-escuro-${escopo}`}>{t("Logo for dark theme (optional)")}</Label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={`logo-escuro-${escopo}`}
            type="file"
            accept="image/png,image/jpeg"
            disabled={enviando}
            onChange={(e) => {
              const arquivo = e.target.files?.[0];
              if (arquivo) void enviar(arquivo, "escuro");
              e.target.value = "";
            }}
            className="max-w-xs text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-sm"
          />
          {logoEscuroGravado ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void remover("escuro")}
              disabled={enviando}
            >
              {t("Remove dark logo")}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-text-muted">
          {t(
            "Use a version that's readable on a dark background. It appears without a white frame. Without it, the default logo keeps the contrast protection. PNG or JPG, up to 512 KB.",
          )}
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm text-text-muted">
          {/*
            `logoGravado`, e não a prop: com a prop, a tela diria "Sem logo
            próprio" LOGO ACIMA da prévia mostrando o logo que a pessoa acabou de
            subir, até o refresh chegar (ou para sempre, quando ele é abortado).
          */}
          {logoGravado
            ? t("How the logo looks in the system's two appearances:")
            : `${t("With no logo of its own, the system uses the logo")} ${t(origemDoHerdado)}. ${t("Here's how it looks:")}`}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              { rotulo: t("Light appearance"), fundo: SUPERFICIE_CLARA },
              { rotulo: t("Dark appearance"), fundo: SUPERFICIE_ESCURA },
            ] as const
          ).map(({ rotulo, fundo }) => (
            <div key={rotulo} className="space-y-1">
              <div
                data-previa-do-logo={rotulo === t("Light appearance") ? "claro" : "escuro"}
                className="flex h-24 items-center justify-center rounded-sm border border-border px-4"
                style={{ backgroundColor: fundo }}
              >
                {(rotulo === t("Dark appearance") ? escuroEmVigor || emVigor : emVigor) ? (
                  // A arte específica dispensa a moldura; o logo único conserva
                  // a proteção do #659. A prévia simula ambos os temas lado a lado.
                  <span
                    className={
                      rotulo === t("Dark appearance") && !escuroEmVigor
                        ? "rounded-md bg-white px-2 py-1 shadow-sm"
                        : undefined
                    }
                  >
                    {/* <img> e não next/image pelo mesmo motivo da barra lateral e da
                      tela de acesso: a URL é do projeto de quem hospeda, e
                      `next/image` exige allowlist de domínios fechada em BUILD — a
                      imagem pré-buildada do self-host recusaria o domínio do
                      operador. Altura fixa e largura livre para não distorcer arte
                      de proporção desconhecida. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        (rotulo === t("Dark appearance") ? escuroEmVigor || emVigor : emVigor) ??
                        undefined
                      }
                      alt={nomeEmVigor}
                      className="max-h-12 w-auto max-w-full object-contain"
                    />
                  </span>
                ) : (
                  <span
                    className="text-sm font-semibold tracking-tight"
                    // O texto acompanha a SUPERFÍCIE, não o tema em que a pessoa
                    // está: um `text-*` do Tailwind sumiria no quadro oposto.
                    style={{ color: melhorFrenteSobre(fundo) }}
                  >
                    {nomeEmVigor}
                  </span>
                )}
              </div>
              <p className="text-xs text-text-muted">{t(rotulo)}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
