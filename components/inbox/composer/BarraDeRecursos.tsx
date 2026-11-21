"use client";
import { useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { recursosDaBarra, type Recurso } from "@/lib/inbox/recursos";
import { secoesDeRespostas, type GrupoDeRespostas } from "@/lib/templates/grupos";
import {
  lerRespostaRapidaGravada,
  type ConteudoDeRespostaRapida,
  type LeituraDeRespostaRapida,
} from "@/lib/inbox/resposta-rapida";
import {
  RECURSOS_VISIVEIS_RECOLHIDA,
  armazenamentoDoNavegador,
  chaveDaBarra,
  gravarBarraAberta,
  lerBarraAberta,
  recursosVisiveis,
  type StorageLeve,
} from "@/lib/inbox/barra-de-respostas";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** A barra de recursos do Inbox (#2833): um botão por TÍTULO cadastrado. */
interface Props {
  recursos: Recurso[];
  onEscolher: (recurso: Recurso) => void;
  disabled?: boolean;
  /**
   * Por que os botões estão desligados, quando o compositor sabe dizer
   * (#3354: "há rascunho no campo, e a resposta rápida o substituiria").
   */
  dica?: string;
  /** O usuário logado — a memória do recolhimento é POR usuário (#3282). */
  usuarioId?: string | null;
  /**
   * Injeção do armazenamento, só para teste. `undefined` (o caso de produção)
   * resolve o `localStorage` do navegador; `null` é "sem memória".
   */
  storage?: StorageLeve | null;
  /**
   * Os GRUPOS de respostas rápidas (#3245). Vazio/ausente = o recurso não
   * existe para esta empresa, e a barra é a de hoje, byte a byte.
   */
  grupos?: GrupoDeRespostas[] | null;
}

/** O ícone de cada conteúdo DE MÍDIA. O texto não tem ícone de propósito: */
const ICONE_DO_CONTEUDO: Record<Exclude<ConteudoDeRespostaRapida, "texto">, string> = {
  imagem: "🖼",
  audio: "🎧",
};

/** A LINHA DA BARRA — uma só, em qualquer largura (#3875). */
const CLASSE_DA_BARRA =
  "flex w-full flex-nowrap items-center gap-1 overflow-x-auto overflow-y-hidden mb-1.5";

/**
 * O rótulo do botão: os ícones das mídias que o clique prepara, na ordem
 * canônica (imagem, áudio), e o título.
 */
function rotuloDoBotao(leitura: LeituraDeRespostaRapida, titulo: string): string {
  if (!leitura.ok) return titulo;
  const icones = leitura.conteudos
    .filter((conteudo): conteudo is Exclude<ConteudoDeRespostaRapida, "texto"> => conteudo !== "texto")
    .map((conteudo) => ICONE_DO_CONTEUDO[conteudo]);
  return icones.length ? `${icones.join("")} ${titulo}` : titulo;
}

export function BarraDeRecursos({
  recursos,
  onEscolher,
  disabled = false,
  dica,
  usuarioId = null,
  storage,
  grupos = null,
}: Props) {
  const t = useT();
  const guarda = storage === undefined ? armazenamentoDoNavegador() : storage;
  const chave = chaveDaBarra(usuarioId);
  const [aberta, setAberta] = useState(false);

  // A memória entra depois da montagem: no servidor não há `localStorage`, e o
  // HTML recolhido é o padrão — a leitura o corrige sem pular layout.
  useEffect(() => {
    setAberta(lerBarraAberta(guarda, chave));
  }, [guarda, chave]);

  const daBarra = recursosDaBarra(recursos);
  if (daBarra.length === 0) return null;

  const { visiveis, restantes } = recursosVisiveis(daBarra, aberta);
  const podeRecolher = daBarra.length > RECURSOS_VISIVEIS_RECOLHIDA;

  function alternar() {
    const proxima = !aberta;
    setAberta(proxima);
    gravarBarraAberta(guarda, chave, proxima);
  }

  // Sem grupo, o caminho é o de hoje: `secoesDeRespostas` devolve `null` e a
  // barra desenha a lista plana do MESMO markup (o componente abaixo é o que …
  const secoes = secoesDeRespostas(visiveis, grupos);
  const controles = (
    <>
      {restantes > 0 && (
        <button
          type="button"
          aria-expanded={false}
          onClick={alternar}
          className="shrink-0 rounded-full border border-dashed border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
        >
          {t("more")} ({restantes})
        </button>
      )}
      {aberta && podeRecolher && (
        <button
          type="button"
          aria-expanded
          onClick={alternar}
          className="shrink-0 rounded-full border border-dashed border-border px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted"
        >
          {t("less")}
        </button>
      )}
    </>
  );

  if (secoes) {
    return (
      <div
        data-testid="barra-de-recursos"
        role="toolbar"
        aria-label={t("Quick replies")}
        className={CLASSE_DA_BARRA}
      >
        {secoes
          .filter((secao) => secao.respostas.length > 0)
          .map((secao) =>
            secao.grupo ? (
              // Grupo: UM botão com o nome; as respostas moram no painel.
              <GrupoEmPopup
                key={secao.grupo.id}
                grupo={secao.grupo}
                respostas={secao.respostas}
                disabled={disabled}
                dica={dica}
                onEscolher={onEscolher}
              />
            ) : (
              // Sem grupo: os botões soltos de sempre, a um clique. O caminho
              // curto não pode ganhar um popup no meio (#3875).
              secao.respostas.map((recurso) => (
                <BotaoDeRecurso
                  key={recurso.id}
                  recurso={recurso}
                  disabled={disabled}
                  dica={dica}
                  onEscolher={onEscolher}
                />
              ))
            ),
          )}
        {controles}
      </div>
    );
  }

  return (
    <div
      data-testid="barra-de-recursos"
      role="toolbar"
      aria-label={t("Quick replies")}
      className={CLASSE_DA_BARRA}
    >
      {visiveis.map((recurso) => (
        <BotaoDeRecurso
          key={recurso.id}
          recurso={recurso}
          disabled={disabled}
          dica={dica}
          onEscolher={onEscolher}
        />
      ))}
      {controles}
    </div>
  );
}

/**
 * O GRUPO COMO GATILHO (#3875) — um botão com o nome do grupo e o painel
 * flutuante com as respostas dele.
 */
function GrupoEmPopup({
  grupo,
  respostas,
  disabled,
  dica,
  onEscolher,
}: {
  grupo: GrupoDeRespostas;
  respostas: Recurso[];
  disabled: boolean;
  dica?: string;
  onEscolher: (recurso: Recurso) => void;
}) {
  const t = useT();
  const [aberto, setAberto] = useState(false);

  return (
    <Popover open={aberto} onOpenChange={setAberto} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-grupo-de-recursos={grupo.id}
          disabled={disabled}
          // Quando o compositor sabe por que está travado (#3354), o motivo vai
          // no gatilho também:
          title={dica}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50 pointer-coarse:min-h-11"
        >
          {grupo.name}
          {/* A contagem é informação VISUAL: o nome acessível do gatilho é o
              nome do grupo ("Abordagem"), não "Abordagem 2". */}
          <span
            aria-hidden
            className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums text-muted-foreground"
          >
            {respostas.length}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        sideOffset={6}
        aria-label={`${t("Group replies")}: ${grupo.name}`}
        className="w-64 p-1"
      >
        <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium text-muted-foreground">
          {grupo.name}
        </p>
        <div data-testid="respostas-do-grupo" className="max-h-64 space-y-0.5 overflow-y-auto">
          {respostas.map((recurso) => (
            <BotaoDeRecurso
              key={recurso.id}
              recurso={recurso}
              disabled={disabled}
              dica={dica}
              bloco
              onEscolher={(escolhido) => {
                setAberto(false);
                onEscolher(escolhido);
              }}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** O botão de UM recurso — o mesmo markup na barra plana e no painel do grupo. */
function BotaoDeRecurso({
  recurso,
  disabled,
  dica,
  bloco = false,
  onEscolher,
}: {
  recurso: Recurso;
  disabled: boolean;
  dica?: string;
  bloco?: boolean;
  onEscolher: (recurso: Recurso) => void;
}) {
  const t = useT();
  // A régua decide o rótulo, o `data-recurso-tipo` e o motivo do título — os
  // três leem a MESMA leitura, e o envio lê a mesma função (#3009).
  const leitura = lerRespostaRapidaGravada(recurso);
  // O bloqueio do compositor e a invalidade do conteúdo são informações
  // diferentes: quando coexistem, nenhuma pode esconder a outra.
  const motivos = [dica, leitura.ok ? undefined : t(leitura.motivo)].filter(
    (motivo): motivo is string => motivo !== undefined,
  );
  return (
    <button
      type="button"
      disabled={disabled}
      data-recurso-id={recurso.id}
      data-recurso-tipo={leitura.ok ? leitura.tipo : "invalida"}
      onClick={() => onEscolher(recurso)}
      title={motivos.length ? motivos.join(" — ") : t("Prepares in the composer — you review and send")}
      className={
        bloco
          ? "flex min-h-11 w-full items-center rounded-md px-2 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50 lg:min-h-0"
          : "shrink-0 rounded-full border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-50"
      }
    >
      {rotuloDoBotao(leitura, recurso.title)}
    </button>
  );
}
