"use client";
import { useT } from "@/hooks/i18n/useT";
import type { BlocoDaPrevia, PreviaDaMensagem } from "@/lib/channels/meta/render-template";

type Tone = "aviso" | "neutro";

const COLORS: Record<
  Tone,
  { moldura: string; rotulo: string; texto: string; borda: string; tracejado: string }
> = {
  aviso: {
    moldura: "border-amber-300/70 bg-background/60 dark:border-amber-800/70 dark:bg-black/25",
    rotulo: "text-amber-900/70 dark:text-amber-200/70",
    texto: "text-amber-900 dark:text-amber-200",
    borda: "border-amber-300/60 dark:border-amber-800/60",
    tracejado: "border-amber-300/70 dark:border-amber-800/70",
  },
  neutro: {
    moldura: "border-border bg-muted/40",
    rotulo: "text-muted-foreground",
    texto: "text-foreground",
    borda: "border-border",
    tracejado: "border-border",
  },
};

function Excerpt({ texto: text }: { texto: string }) {
  const parts = text.split(/(\{\{\w+\}\})/g);
  return (
    <>
      {parts.map((part, i) =>
        /^\{\{\w+\}\}$/.test(part) ? (
          <span
            key={i}
            data-testid="parametro-em-falta"
            className="rounded-md bg-primary/10 px-1 py-0.5 font-mono text-[11px] font-medium text-primary ring-1 ring-primary/20"
          >
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function Block({ bloco: block, prefixo: prefix, tom: tone }: { bloco: BlocoDaPrevia; prefixo: string; tom: Tone }) {
  const t = useT();
  const color = COLORS[tone];
  return (
    <>
      {block.midia && (
        <div data-testid={`${prefix}midia`} className="min-w-0">
          {block.midia.link ? (
            block.midia.formato === "image" ? (
              <img
                src={block.midia.link}
                alt={t("Header media preview")}
                className={`max-h-36 w-full rounded-md border object-cover ${color.borda}`}
              />
            ) : block.midia.formato === "video" ? (
              <video
                src={block.midia.link}
                controls
                preload="metadata"
                className={`max-h-36 w-full rounded-md border ${color.borda}`}
              />
            ) : (
              <a
                href={block.midia.link}
                target="_blank"
                rel="noreferrer"
                className="block truncate rounded-md border border-input bg-background px-2 py-1 text-xs underline"
              >
                {block.midia.link}
              </a>
            )
          ) : (
            <p className={`text-xs ${color.rotulo}`}>
              {t("Paste the media link to see the preview here.")}
            </p>
          )}
        </div>
      )}

      {block.cabecalho && (
        <p
          data-testid={`${prefix}cabecalho`}
          className={`text-sm font-semibold wrap-anywhere ${color.texto}`}
        >
          <Excerpt texto={block.cabecalho} />
        </p>
      )}

      {block.corpo && (
        <p
          data-testid={`${prefix}corpo`}
          className={`text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap ${color.texto}`}
        >
          <Excerpt texto={block.corpo} />
        </p>
      )}
    </>
  );
}

function Buttons({ bloco: blockLocal, prefixo: prefixLocal, tom: toneLocal }: { bloco: BlocoDaPrevia; prefixo: string; tom: Tone }) {
  if (blockLocal.botoes.length === 0) return null;
  return (
    <div
      data-testid={`${prefixLocal}botoes`}
      className={`flex flex-col gap-1 border-t pt-1.5 ${COLORS[toneLocal].borda}`}
    >
      {blockLocal.botoes.map((button, i) => (
        <div
          key={`${button.tipo}:${i}`}
          className="flex items-center justify-between gap-2 rounded-md border border-input bg-background px-2 py-1 text-xs"
        >
          <span className="font-medium">
            <Excerpt texto={button.texto} />
          </span>
          {button.url && (
            <span className="min-w-0 truncate text-muted-foreground">
              <Excerpt texto={button.url} />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export function PreviaDoModelo({ previa: preview, tom: toneLocal2 = "aviso" }: { previa: PreviaDaMensagem; tom?: Tone }) {
  const t = useT();
  const colorLocal = COLORS[toneLocal2];
  return (
    <div
      data-testid="previa-modelo"
      role="group"
      aria-label={t("Message preview")}
      className={`mt-2 flex flex-col gap-1.5 rounded-md border p-2.5 ${colorLocal.moldura}`}
    >
      <span className={`text-[10px] font-medium tracking-wide uppercase ${colorLocal.rotulo}`}>
        {t("Message preview")}
      </span>

      <Block bloco={preview} prefixo="previa-" tom={toneLocal2} />

      {preview.rodape && (
        <p data-testid="previa-rodape" className={`text-[11px] ${colorLocal.rotulo}`}>
          {preview.rodape}
        </p>
      )}

      <Buttons bloco={preview} prefixo="previa-" tom={toneLocal2} />

      {preview.cards.map((card) => (
        <div
          key={card.indice}
          className={`flex flex-col gap-1.5 rounded-md border border-dashed p-1.5 ${colorLocal.tracejado}`}
        >
          <span className={`text-[10px] font-medium tracking-wide uppercase ${colorLocal.rotulo}`}>
            {t("Carousel item")} {card.indice + 1}
          </span>
          <Block bloco={card} prefixo={`previa-card-${card.indice}-`} tom={toneLocal2} />
          <Buttons bloco={card} prefixo={`previa-card-${card.indice}-`} tom={toneLocal2} />
        </div>
      ))}
    </div>
  );
}
