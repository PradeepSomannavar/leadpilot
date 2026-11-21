"use client";

import * as React from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type {
  FunilComDatas,
  ItemDeDataDoNegocio,
  JanelaDeDias,
} from "@/lib/agenda/datas-dos-negocios";
import { escolhaPadraoDaCamada, type EscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { cn } from "@/lib/utils";

/** A camada "Datas dos negócios" da Agenda (#3221). */

/** Valor sentinela do "sem segundo campo". */
const SEM_SEGUNDO_CAMPO = "-sem-segundo-campo";

/** As recusas da rota que fazem a camada ESQUECER a escolha (#3221). */
const RECUSAS_QUE_ESQUECEM = ["campo_nao_e_data", "data_de_calendario_invalida"] as const;
type RecusaDaCamada = (typeof RECUSAS_QUE_ESQUECEM)[number];

interface Props {
  /** Os funis que declaram campo de data — descobertos no servidor. Vazio = a camada nem aparece. */
  funis: FunilComDatas[];
  /** O recorte desenhado na grade, em `YYYY-MM-DD` do fuso da organização. */
  janela: JanelaDeDias;
  /**
   * A escolha que a pessoa deixou (#4436), lida no servidor do
   * `raw_user_meta_data` dela e JÁ saneada contra `funis` — funil arquivado ou …
   */
  escolhaInicial?: EscolhaDaCamada;
  /**
   * Grava a escolha inteira a cada mudança. A Agenda passa a action que escreve
   * no metadata da pessoa;
   */
  aoEscolher?: (escolha: EscolhaDaCamada) => void;
}

/** `YYYY-MM-DD` → `Date` no calendário local, ao meio-dia. */
function diaLocal(chave: string): Date {
  const [ano, mes, dia] = chave.split("-").map(Number);
  // Meio-dia, e não meia-noite: um `Date` de meia-noite local está a três horas
  // do dia anterior em UTC, e qualquer formatação que passe por UTC voltaria um …
  return new Date(ano!, mes! - 1, dia!, 12, 0, 0);
}

export function CamadaDatasDosNegocios({ funis, janela, escolhaInicial, aoEscolher }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();

  /** A escolha de abertura é a GRAVADA (#4436), não o padrão. */
  const escolhaDeAbertura = escolhaInicial ?? escolhaPadraoDaCamada();
  const [ligada, setLigada] = React.useState(escolhaDeAbertura.ligada);
  const [funilEscolhido, setFunilEscolhido] = React.useState<string | null>(escolhaDeAbertura.funilId);
  const [campoEscolhido, setCampoEscolhido] = React.useState<string | null>(escolhaDeAbertura.campo);
  const [campoFimEscolhido, setCampoFimEscolhido] = React.useState<string | null>(
    escolhaDeAbertura.campoFim,
  );
  /** A RESPOSTA é carimbada com a chave da pergunta que a produziu. */
  const [resposta, setResposta] = React.useState<{
    chave: string;
    itens: ItemDeDataDoNegocio[];
    truncado: boolean;
  } | null>(null);
  /** A falha, também carimbada: só vale para a consulta que a produziu. */
  const [falha, setFalha] = React.useState<{ chave: string; tipo: "geral" | RecusaDaCamada } | null>(
    null,
  );
  /** O motivo pelo qual a escolha foi esquecida. */
  const [escolhaEsquecida, setEscolhaEsquecida] = React.useState<RecusaDaCamada | null>(null);

  /**
   * Derivados, não sincronizados por efeito — a mesma regra do Calendário do
   * funil (`components/kanban/CalendarioDoFunil.tsx`):
   */
  const funil = funis.find((f) => f.id === funilEscolhido) ?? funis[0] ?? null;
  const campo = funil && campoEscolhido && funil.campos.some((c) => c.key === campoEscolhido)
    ? campoEscolhido
    : null;
  const campoFim =
    campo && campoFimEscolhido && campoFimEscolhido !== campo &&
    (funil?.campos.some((c) => c.key === campoFimEscolhido) ?? false)
      ? campoFimEscolhido
      : null;

  const funilId = ligada ? (funil?.id ?? null) : null;
  const campoDaBusca = funilId ? campo : null;
  /** O funil que a tela mostra. É ele que se grava mesmo com a camada DESLIGADA: */
  const funilDaEscolha = funil?.id ?? null;

  /** A consulta depende de PRIMITIVOS, e não de um objeto montado no render. */
  const chaveDaConsulta = campoDaBusca
    ? `${funilId}|${campoDaBusca}|${campoFim ?? ""}|${janela.de}|${janela.ate}`
    : null;

  React.useEffect(() => {
    // Sem pergunta não há busca — e NÃO há limpeza de estado aqui: quem não tem
    // consulta não desenha item nenhum, porque os itens são derivados da chave.
    if (!chaveDaConsulta || !funilId || !campoDaBusca) return;

    const chave = chaveDaConsulta;
    const controle = new AbortController();
    const parametros = new URLSearchParams({
      pipeline_id: funilId,
      campo: campoDaBusca,
      de: janela.de,
      ate: janela.ate,
    });
    if (campoFim) parametros.set("campo_fim", campoFim);

    fetch(`/api/v1/agenda/datas-dos-negocios?${parametros.toString()}`, {
      signal: controle.signal,
    })
      .then(async (retorno) => {
        const corpo = (await retorno.json()) as {
          data?: { itens: ItemDeDataDoNegocio[]; truncado: boolean };
          error?: { code?: string };
        };
        if (!retorno.ok || !corpo.data) {
          // `campo_nao_e_data` tem tratamento próprio (decisão (c) da issue):
          const codigo = corpo.error?.code;
          const recusa: RecusaDaCamada | null =
            codigo === "campo_nao_e_data" || codigo === "data_de_calendario_invalida"
              ? codigo
              : null;
          setFalha({ chave, tipo: recusa ?? "geral" });
          if (recusa) {
            setEscolhaEsquecida(recusa);
            setCampoEscolhido(null);
          }
          return;
        }
        setResposta({ chave, itens: corpo.data.itens, truncado: corpo.data.truncado });
      })
      .catch((erroDoFetch: unknown) => {
        if (erroDoFetch instanceof Error && erroDoFetch.name === "AbortError") return;
        setFalha({ chave, tipo: "geral" });
      });

    return () => controle.abort();
  }, [chaveDaConsulta, funilId, campoDaBusca, campoFim, janela.de, janela.ate]);

  /** A ESCOLHA VAI PARA O SERVIDOR A CADA MUDANÇA (#4436, item 1). */
  const jaGravou = React.useRef(false);
  React.useEffect(() => {
    if (!jaGravou.current) {
      jaGravou.current = true;
      return;
    }
    if (!aoEscolher) return;
    aoEscolher({ ligada, funilId: funilDaEscolha, campo, campoFim });
  }, [aoEscolher, ligada, funilDaEscolha, campo, campoFim]);

  // Sem funil com campo de data não há camada a oferecer: a tela fica EXATAMENTE
  // como era antes desta entrega — nem o interruptor aparece.
  if (funis.length === 0) return null;

  // ─── O que esta consulta sabe, e o que é de outra ─────────────────────────
  const itens = resposta && resposta.chave === chaveDaConsulta ? resposta.itens : null;
  const truncado = resposta && resposta.chave === chaveDaConsulta ? resposta.truncado : false;
  const erro = escolhaEsquecida
    ? escolhaEsquecida
    : falha && falha.chave === chaveDaConsulta
      ? falha.tipo
      : null;
  // "Carregando" é o intervalo entre a pergunta e a resposta dela — e não um
  // estado que precisa ser ligado e desligado à mão em cada ramo.
  const carregando = chaveDaConsulta !== null && itens === null && erro === null;

  const campos = funil?.campos ?? [];
  const porDia = new Map<string, ItemDeDataDoNegocio[]>();
  for (const item of itens ?? []) {
    const doDia = porDia.get(item.dia);
    if (doDia) doDia.push(item);
    else porDia.set(item.dia, [item]);
  }

  return (
    <section
      data-testid="camada-datas-dos-negocios"
      data-camada={ligada ? "ligada" : "desligada"}
      className="rounded-lg border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            data-testid="camada-datas-alternar"
            aria-pressed={ligada}
            onClick={() => setLigada((atual) => !atual)}
            className={cn(
              "min-h-11 rounded-md px-3 py-1 text-xs font-medium transition-colors lg:min-h-0",
              "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
              ligada
                ? "bg-accent text-accent-foreground"
                : "text-text-muted hover:bg-surface-elevated hover:text-text",
            )}
          >
            {t("Deal dates")}
          </button>
          {ligada ? (
            <span className="text-xs text-text-muted">
              {t("Read-only: to change the date, open the deal.")}
            </span>
          ) : null}
        </div>

        {ligada ? (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={funil?.id ?? undefined}
              onValueChange={(valor) => {
                // Funil novo, campos novos: manter a escolha anterior apontaria
                // para uma chave que o outro funil não declara.
                setFunilEscolhido(valor);
                setCampoEscolhido(null);
                setCampoFimEscolhido(null);
                // O aviso fala do funil anterior: neste, nenhum campo sumiu.
                setEscolhaEsquecida(null);
              }}
            >
              <SelectTrigger
                aria-label={t("Dates pipeline")}
                data-testid="camada-datas-funil"
                className="h-9 w-auto text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {funis.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={campo ?? ""}
              onValueChange={(valor) => {
                setCampoEscolhido(valor);
                // Escolha nova é página virada: o aviso de campo que sumiu (ou
                // de data impossível) já cumpriu o papel e não pode acompanhar …
                setEscolhaEsquecida(null);
                if (valor === campoFimEscolhido) setCampoFimEscolhido(null);
              }}
            >
              <SelectTrigger
                aria-label={t("Deal date field")}
                data-testid="camada-datas-campo"
                className="h-9 w-auto text-xs"
              >
                <SelectValue placeholder={t("Choose the date field")} />
              </SelectTrigger>
              <SelectContent>
                {campos.map((c) => (
                  <SelectItem key={c.key} value={c.key}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {campo ? (
              <Select
                value={campoFim ?? SEM_SEGUNDO_CAMPO}
                onValueChange={(valor) =>
                  setCampoFimEscolhido(valor === SEM_SEGUNDO_CAMPO ? null : valor)
                }
              >
                <SelectTrigger
                  aria-label={t("Second date field")}
                  data-testid="camada-datas-campo-fim"
                  className="h-9 w-auto text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SEM_SEGUNDO_CAMPO}>{t("No second field")}</SelectItem>
                  {campos
                    .filter((c) => c.key !== campo)
                    .map((c) => (
                      <SelectItem key={c.key} value={c.key}>
                        {c.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        ) : null}
      </div>

      {ligada ? (
        <div data-testid="camada-datas-itens" className="max-h-64 overflow-y-auto border-t px-3 py-2">
          {/*
            O MOTIVO e o CORPO são independentes, e não um `else` do outro.

            Quando o campo escolhido deixa de existir no funil (decisão (c)), a
            camada faz DUAS coisas: diz por que a escolha sumiu E volta a pedir
            o campo. Como ramos exclusivos, o aviso de erro engolia o pedido e a
            tela ficava sem saída — medido no primeiro run deste teste.
          */}
          {erro === "campo_nao_e_data" ? (
            <p data-testid="camada-datas-erro" className="text-xs text-text-muted">
              {t("This date field no longer exists in this pipeline.")}
            </p>
          ) : erro === "data_de_calendario_invalida" ? (
            <p data-testid="camada-datas-erro" className="text-xs text-text-muted">
              {t("The period date doesn't exist on the calendar.")}
            </p>
          ) : erro === "geral" ? (
            <p data-testid="camada-datas-erro" className="text-xs text-danger">
              {t("We couldn't load the deal dates.")}
            </p>
          ) : null}
          {!campo ? (
            <p data-testid="camada-datas-aviso" className="text-xs text-text-muted">
              {t("Choose the date field to see the deals on the calendar.")}
            </p>
          ) : erro ? null : carregando && itens === null ? (
            <p className="text-xs text-text-muted">{t("Loading…")}</p>
          ) : porDia.size === 0 ? (
            <p data-testid="camada-datas-vazio" className="text-xs text-text-muted">
              {t("No deals with that date field in this period.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {Array.from(porDia.entries()).map(([dia, doDia]) => (
                <li key={dia} data-testid={`camada-datas-dia-${dia}`}>
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-text-muted">
                    {new Intl.DateTimeFormat(tag, {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    }).format(diaLocal(dia))}
                  </p>
                  <ul className="mt-1 flex flex-col gap-1">
                    {doDia.map((item) => (
                      <li key={`${item.negocio.id}-${item.dia}`}>
                        {/* Só leitura: o clique ABRE o negócio no funil; não
                            move nada. É o `?lead=` que o quadro já entende. */}
                        <a
                          data-testid={`camada-datas-item-${item.negocio.id}`}
                          href={`/app/pipelines/${item.negocio.funilId}?lead=${item.negocio.id}`}
                          className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-1.5 py-1 text-xs hover:bg-surface-elevated lg:min-h-0"
                        >
                          <span className="font-medium">{item.negocio.titulo}</span>
                          <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-text-muted">
                            {item.rotulos.join(" · ")}
                          </span>
                          <span className="text-text-muted">
                            {item.negocio.funilNome}
                            {item.negocio.etapaNome ? ` · ${item.negocio.etapaNome}` : ""}
                          </span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {truncado ? (
            <p data-testid="camada-datas-truncado" className="mt-2 text-xs text-text-muted">
              {t("There are more deals than fit here. Narrow the period or the pipeline.")}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
