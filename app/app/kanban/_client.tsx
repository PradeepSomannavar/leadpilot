"use client";
import { useState } from "react";
import Link from "next/link";

import { useActiveOrg } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";

import { ImportLeads } from "./_components/ImportLeads";
import { EmptyPipeline } from "@/components/empty";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ApiError } from "@/lib/api/types";
import {
  Archive,
  ArrowBendUpLeft,
  CaretDown,
  CaretUp,
  Check,
  PencilSimple,
  Plus,
  Trash,
} from "@/lib/ui/icons";
import { useArchivePipeline, useCreatePipeline, useEditPipeline } from "@/hooks/pipelines/usePipelines";

export interface PipelineListItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  is_default: boolean;
  is_client_pipeline?: boolean;
}

/** O vizinho DE CIMA depois de mover o funil uma casa (`null` = primeiro da lista). */
export function neighborWhenMoving(
  funis: PipelineListItem[],
  i: number,
  direcao: "subir" | "descer",
): string | null {
  if (direcao === "subir") return funis[i - 2]?.id ?? null;
  return funis[i + 1]?.id ?? null;
}

/** O `id` do `<ul>` da gaveta de arquivados — o que o botão da gaveta controla. */
const ID_DA_LISTA_DE_ARQUIVADOS = "funis-arquivados";

/** A mensagem que a rota escreveu, ou uma frase honesta quando não há nenhuma. */
function textoDoErro(e: unknown, t: (texto: string) => string): string {
  if (e instanceof ApiError) return t(e.message);
  if (e instanceof Error && e.message) return e.message;
  return t("I couldn't complete that action. Try again.");
}

export function PipelinesClient({
  funis: funisDoServidor,
  arquivados: arquivadosDoServidor,
  podeGerenciar,
  podeImportar,
}: {
  funis: PipelineListItem[];
  /** O que foi arquivado (#979) — SEPARADO dos vivos, nunca concatenado. */
  arquivados: PipelineListItem[];
  /** Espelha o `requireRole("manager")` das rotas — ver o comentário da page. */
  podeGerenciar: boolean;
  /** Espelha o `requireRole("agent")` de `POST /api/v1/leads/import`. */
  podeImportar: boolean;
}) {
  const t = useT();
  /**
   * O funil de clientes só tem efeito com a regra "Clientes pela agenda" ligada
   * (migration 0262): desligada, o roteamento ignora a marca.
   */
  // As DUAS regras de "é cliente" mantêm o funil de clientes em uso: a da agenda
  // (migration 0262) e a da venda (#3644).
  const orgAtiva = useActiveOrg();
  const clientesLigado =
    orgAtiva?.cliente_pela_agenda === true || orgAtiva?.cliente_pela_venda === true;
  /** ⚠️ A LISTA VEM DO SERVIDOR E É ATUALIZADA PELO CORPO DA RESPOSTA. */
  const [funis, setFunis] = useState<PipelineListItem[]>(funisDoServidor);
  const [arquivados, setArquivados] = useState<PipelineListItem[]>(arquivadosDoServidor);
  const [ultimoDoServidor, setUltimoDoServidor] = useState<PipelineListItem[]>(funisDoServidor);
  // Ajuste DURANTE o render, não em efeito: é o padrão do React para "a prop
  // mudou, reponha o estado" e não dispara render em cascata (o efeito …
  if (funisDoServidor !== ultimoDoServidor) {
    setUltimoDoServidor(funisDoServidor);
    setFunis(funisDoServidor);
    setArquivados(arquivadosDoServidor);
  }

  const criar = useCreatePipeline();
  const editar = useEditPipeline();
  const arquivar = useArchivePipeline();

  const [novo, setNovo] = useState<string | null>(null);
  const [renomeando, setRenomeando] = useState<{ id: string; nome: string } | null>(null);
  const [arquivando, setArquivando] = useState<{ id: string; erro: string | null } | null>(null);
  const [excluindo, setExcluindo] = useState<{ id: string; erro: string | null } | null>(null);
  const [arquivoAberto, setArquivoAberto] = useState(false);
  const [erro, setErro] = useState<{ id: string | null; texto: string } | null>(null);

  const ocupado = criar.isPending || editar.isPending || arquivar.isPending;

  /** As DUAS listas vêm de toda resposta, e as duas se aplicam juntas. */
  function aplicarResposta(r: { data: { pipelines: PipelineListItem[]; arquivados: PipelineListItem[] } }) {
    setFunis(r.data.pipelines);
    setArquivados(r.data.arquivados);
  }

  function criarFunil() {
    const nome = (novo ?? "").trim();
    if (!nome) return;
    setErro(null);
    criar.mutate(nome, {
      onSuccess: (r) => {
        aplicarResposta(r);
        setNovo(null);
      },
      onError: (e) => setErro({ id: null, texto: textoDoErro(e, t) }),
    });
  }

  function aplicar(id: string, patch: Parameters<typeof editar.mutate>[0]["patch"]) {
    setErro(null);
    editar.mutate(
      { id, patch },
      {
        onSuccess: (r) => {
          aplicarResposta(r);
          setRenomeando(null);
        },
        onError: (e) => setErro({ id, texto: textoDoErro(e, t) }),
      },
    );
  }

  function pedirArquivamento(id: string, definitivo: boolean) {
    setErro(null);
    arquivar.mutate(
      { id, definitivo },
      {
        onSuccess: (r) => {
          aplicarResposta(r);
          setArquivando(null);
        },
        // A recusa fica NO PAINEL, não numa faixa longe do botão: ela é a
        // resposta à pergunta que o usuário acabou de fazer.
        onError: (e) => setArquivando({ id, erro: textoDoErro(e, t) }),
      },
    );
  }

  /** Excluir de vez a partir da GAVETA do arquivo. */
  function excluirDoArquivo(id: string) {
    setErro(null);
    arquivar.mutate(
      { id, definitivo: true },
      {
        onSuccess: (r) => {
          aplicarResposta(r);
          setExcluindo(null);
        },
        onError: (e) => setExcluindo({ id, erro: textoDoErro(e, t) }),
      },
    );
  }

  const formularioDeCriacao = novo !== null && (
    <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center" data-testid="form-novo-funil">
      <Input
        autoFocus
        value={novo}
        onChange={(e) => setNovo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") criarFunil();
          if (e.key === "Escape") setNovo(null);
        }}
        placeholder={t("Pipeline name — e.g.: Consultations, Construction, Enrollments")}
        aria-label={t("New pipeline name")}
        data-testid="nome-do-novo-funil"
        disabled={ocupado}
      />
      <div className="flex gap-2">
        <Button onClick={criarFunil} disabled={ocupado || !novo.trim()} data-testid="confirmar-novo-funil">
          {t("Create pipeline")}
        </Button>
        <Button variant="ghost" onClick={() => setNovo(null)} disabled={ocupado}>
          {t("Cancel")}
        </Button>
      </div>
    </Card>
  );

  /** A GAVETA DO ARQUIVO (#979) — a porta de volta que não existia. */
  const gavetaDeArquivados = podeGerenciar && arquivados.length > 0 && (
    <div className="flex flex-col gap-2" data-testid="arquivados">
      <Button
        variant="ghost"
        size="sm"
        className="self-start text-muted-foreground"
        onClick={() => setArquivoAberto((aberto) => !aberto)}
        aria-expanded={arquivoAberto}
        aria-controls={ID_DA_LISTA_DE_ARQUIVADOS}
        data-testid="arquivados-abrir"
      >
        <Archive size={16} className="mr-2" aria-hidden />
        {t("Archived pipelines")} ({arquivados.length})
        {arquivoAberto ? (
          <CaretUp size={16} className="ml-2" aria-hidden />
        ) : (
          <CaretDown size={16} className="ml-2" aria-hidden />
        )}
      </Button>

      {arquivoAberto && (
        <>
          <p className="text-xs text-muted-foreground" data-testid="arquivados-explicacao">
            {t(
              "An archived pipeline doesn't appear in the list or receive new deals. Opening it is read-only: nothing changes until you unarchive it. Bring it back to use it again, or delete it permanently to free up the name.",
            )}
          </p>
          <ul
            id={ID_DA_LISTA_DE_ARQUIVADOS}
            className="flex flex-col divide-y divide-border rounded-md border border-border"
          >
            {arquivados.map((funil) => {
              const excluindoAqui = excluindo?.id === funil.id ? excluindo : null;

              return (
                <li
                  key={funil.id}
                  className="flex flex-col gap-3 p-4"
                  data-testid={`arquivado-${funil.id}`}
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    {/*
                      LINK, e não `<span>` (#1298): decidir entre tirar do arquivo
                      e excluir de vez exige OLHAR o que ficou dentro — e até aqui
                      a única porta era desarquivar, abrir e arquivar de novo (três
                      escritas e duas linhas de auditoria para uma leitura; a
                      segunda escrita é a que se esquece). O destino é o MESMO da
                      lista viva, e abrir não muda o estado do funil.
                    */}
                    <Link
                      href={`/app/pipelines/${funil.id}`}
                      className="min-h-6 min-w-0 flex-1 truncate py-0.5 text-sm text-muted-foreground underline-offset-2 hover:text-text hover:underline"
                      aria-label={`${t("Open")} «${funil.name}» ${t("without unarchiving")}`}
                      data-testid={`abrir-arquivado-${funil.id}`}
                    >
                      {funil.name}
                    </Link>
                    <span className="shrink-0 text-xs text-muted-foreground">/{funil.slug}</span>
                    <div className="flex shrink-0 flex-wrap gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => aplicar(funil.id, { is_archived: false })}
                        disabled={ocupado}
                        data-testid={`desarquivar-${funil.id}`}
                      >
                        <ArrowBendUpLeft size={16} className="mr-1" aria-hidden />{" "}
                        {t("Unarchive")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setErro(null);
                          setExcluindo({ id: funil.id, erro: null });
                        }}
                        disabled={ocupado}
                        data-testid={`excluir-arquivado-${funil.id}`}
                      >
                        <Trash size={16} className="mr-1" aria-hidden /> {t("Delete permanently")}
                      </Button>
                    </div>
                  </div>

                  {erro?.id === funil.id && (
                    <p
                      className="text-sm leading-relaxed text-destructive"
                      data-testid={`erro-arquivado-${funil.id}`}
                    >
                      {erro.texto}
                    </p>
                  )}

                  {/*
                    `AlertDialog`, e não `Card`: é o padrão que
                    `docs/doctrine/destructive-requests-confirmation.md` (§Como aplicar)
                    fixa para o clique que apaga, o mesmo do quadro
                    (`KanbanCardActions`). O `Card` avisava, mas o foco ficava
                    solto na página e o leitor de tela continuava lendo a lista
                    atrás da pergunta — quem navega por teclado podia confirmar
                    sem nunca ter passado pela pergunta.
                  */}
                  <AlertDialog
                    open={excluindoAqui !== null}
                    onOpenChange={(aberto) => {
                      if (!aberto) setExcluindo(null);
                    }}
                  >
                    <AlertDialogContent
                      className="sm:max-w-md"
                      data-testid={`excluir-painel-${funil.id}`}
                    >
                      <AlertDialogHeader>
                        <AlertDialogTitle>
                          {t("Delete permanently")} «{funil.name}»?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                          {t(
                            "This can't be undone: the pipeline and its stages disappear. If it has already received a deal, the deletion is refused and it stays archived.",
                          )}
                        </AlertDialogDescription>
                      </AlertDialogHeader>

                      {excluindoAqui?.erro && (
                        // A recusa da rota, INTEIRA: é ela que diz quantos
                        // negócios o funil tem, ou qual formulário aponta para …
                        <p
                          className="text-sm leading-relaxed"
                          data-testid={`excluir-erro-${funil.id}`}
                        >
                          {excluindoAqui?.erro}
                        </p>
                      )}

                      <AlertDialogFooter>
                        <AlertDialogCancel
                          disabled={ocupado}
                          data-testid={`excluir-cancelar-${funil.id}`}
                        >
                          {t("Cancel")}
                        </AlertDialogCancel>
                        {/*
                          `preventDefault` porque o `AlertDialogAction` fecha o
                          diálogo no próprio clique: sem ele a pergunta sumiria
                          ANTES de o servidor responder, e uma recusa chegaria
                          sobre uma tela que já disse "pronto". Quem fecha é o
                          `onSuccess`; o `disabled` evita o envio em dobro.
                        */}
                        <AlertDialogAction
                          className={buttonVariants({ variant: "destructive" })}
                          disabled={ocupado}
                          data-testid={`excluir-confirmar-${funil.id}`}
                          onClick={(e) => {
                            e.preventDefault();
                            excluirDoArquivo(funil.id);
                          }}
                        >
                          {t("Delete permanently")}
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );

  if (funis.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        {formularioDeCriacao}
        {novo === null && (
          // ⚠️ O BOTÃO CRIA AQUI MESMO. O texto anterior mandava "Ir para
          // Configurações", e lá a tela de funis mandava de volta para o quadro …
          <EmptyPipeline
            primary={
              podeGerenciar
                ? { label: t("Create my first pipeline"), onClick: () => setNovo("") }
                : undefined
            }
          />
        )}
        {erro && (
          <p className="text-sm text-destructive" data-testid="erro-geral">
            {erro.texto}
          </p>
        )}
        {/* Sem nenhum funil vivo, a gaveta é a ÚNICA saída de quem tem tudo
            arquivado — e sem ela a tela mandaria criar um funil novo por cima
            de um arquivo que o usuário não consegue ver. */}
        {gavetaDeArquivados}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {(podeGerenciar || podeImportar) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          {/* A porta da importação fica AQUI, e não numa tela própria: é desta
              lista que se escolhe o funil, e a planilha precisa de um destino.
              Uma rota nova exigiria um item de menu para uma coisa que se faz
              uma vez por mês — ruído permanente para um gesto ocasional. */}
          {podeImportar ? <ImportLeads funis={funis} /> : null}
          {podeGerenciar && novo === null ? (
            <Button onClick={() => setNovo("")} disabled={ocupado} data-testid="novo-funil" className="w-full sm:w-auto">
              <Plus size={16} className="mr-2" aria-hidden /> {t("New pipeline")}
            </Button>
          ) : null}
        </div>
      )}

      {formularioDeCriacao}

      {erro?.id === null && (
        <p className="text-sm text-destructive" data-testid="erro-geral">
          {erro.texto}
        </p>
      )}

      <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
        {funis.map((funil, i) => {
          const renomeandoAqui = renomeando?.id === funil.id ? renomeando : null;
          const arquivandoAqui = arquivando?.id === funil.id ? arquivando : null;
          const erroDaLinha = erro?.id === funil.id ? erro.texto : null;

          return (
            <li key={funil.id} className="flex flex-col gap-3 p-4" data-testid={`funil-${funil.id}`}>
              {/* `sm:flex-wrap`: a linha do funil QUEBRA em vez de espremer a
                  coluna do nome. Em ~900px o grupo de ações (Renomear/Tornar
                  padrão/Funil de clientes/Arquivar) e o `shrink-0` que ele
                  tinha tomavam a largura toda, a coluna do nome (`flex-1`)
                  colapsava para 0 e o nome sumia sob os selos — com os botões
                  passando da borda do cartão. Deixando a linha quebrar, quando
                  os botões não couberem eles descem para a linha de baixo,
                  DENTRO do cartão; em janela cheia continuam ao lado, como
                  sempre. Vale em qualquer largura: não há breakpoint novo, só
                  a permissão de quebrar. */}
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                {podeGerenciar && (
                  <div className="flex shrink-0 flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`${t("Move up")} «${funil.name}» ${t("in the list")}`}
                      data-testid={`subir-${funil.id}`}
                      disabled={ocupado || i === 0}
                      onClick={() => aplicar(funil.id, { depois_de: neighborWhenMoving(funis, i, "subir") })}
                    >
                      <CaretUp size={16} aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`${t("Move down")} «${funil.name}» ${t("in the list")}`}
                      data-testid={`descer-${funil.id}`}
                      disabled={ocupado || i === funis.length - 1}
                      onClick={() => aplicar(funil.id, { depois_de: neighborWhenMoving(funis, i, "descer") })}
                    >
                      <CaretDown size={16} aria-hidden />
                    </Button>
                  </div>
                )}

                {/* SEM `min-w-*`: o piso da coluna do nome é o PRÓPRIO conteúdo
                    (min-width automático = palavra mais longa do nome + selos).
                    Com `min-w-0` ela encolhia até 0 e o nome ia para baixo dos
                    selos; um piso fixo (`min-w-40`, 160px) também não basta,
                    porque «Padrão» + «Clientes» com os espaços já ocupam ~139px
                    e «Predeterminado» (es) passa sozinho dos 160px. Com o piso
                    no conteúdo, quando não cabe é a LINHA que quebra
                    (`sm:flex-wrap` acima), não o selo que cruza o slug. */}
                <div className="flex-1">
                  {renomeandoAqui ? (
                    <div className="flex gap-2">
                      <Input
                        autoFocus
                        value={renomeandoAqui.nome}
                        onChange={(e) => setRenomeando({ id: funil.id, nome: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") aplicar(funil.id, { name: renomeandoAqui.nome });
                          if (e.key === "Escape") setRenomeando(null);
                        }}
                        aria-label={`${t("New name for")} «${funil.name}»`}
                        data-testid={`nome-${funil.id}`}
                        disabled={ocupado}
                      />
                      <Button
                        size="sm"
                        onClick={() => aplicar(funil.id, { name: renomeandoAqui.nome })}
                        disabled={ocupado || !renomeandoAqui.nome.trim()}
                        data-testid={`salvar-nome-${funil.id}`}
                      >
                        {t("Save")}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setRenomeando(null)} disabled={ocupado}>
                        {t("Cancel")}
                      </Button>
                    </div>
                  ) : (
                    <Link
                      href={`/app/pipelines/${funil.id}`}
                      className="group flex flex-col"
                      data-testid={`abrir-${funil.id}`}
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-medium group-hover:underline">{funil.name}</span>
                        {funil.is_default && (
                          <Badge variant="secondary" className="text-[10px]">
                            {t("Default")}
                          </Badge>
                        )}
                        {clientesLigado && funil.is_client_pipeline && (
                          <Badge variant="secondary" className="text-[10px]">
                            {t("Clients")}
                          </Badge>
                        )}
                      </span>
                      {funil.description && (
                        <span className="text-xs text-muted-foreground">{funil.description}</span>
                      )}
                    </Link>
                  )}
                </div>

                <span className="shrink-0 text-xs text-muted-foreground">/{funil.slug}</span>

                {/*
                  SEM `shrink-0`, que era a CAUSA: com ele o grupo exigia a
                  largura de todos os botões numa linha só (~419px de um cartão
                  de ~556px) e empurrava tudo para fora; a coluna do nome é que
                  encolhia. Agora o grupo pode encolher e, se ainda faltar
                  espaço na linha, a própria linha quebra (`sm:flex-wrap`) e ele
                  desce inteiro, dentro do cartão.
                */}
                {podeGerenciar && !renomeandoAqui && (
                  <div className="flex min-w-0 flex-wrap gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setRenomeando({ id: funil.id, nome: funil.name })}
                      disabled={ocupado}
                      data-testid={`renomear-${funil.id}`}
                    >
                      <PencilSimple size={16} className="mr-1" aria-hidden /> {t("Rename")}
                    </Button>
                    {!funil.is_default && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => aplicar(funil.id, { is_default: true })}
                        disabled={ocupado}
                        data-testid={`padrao-${funil.id}`}
                      >
                        <Check size={16} className="mr-1" aria-hidden /> {t("Make default")}
                      </Button>
                    )}
                    {/*
                      Ligar e desligar no MESMO lugar, ao contrário de "Tornar
                      padrão", que só liga: toda organização precisa de um funil
                      padrão, nenhuma precisa de um funil de clientes. Quem
                      experimentou tem de conseguir desfazer sem pedir ajuda.
                    */}
                    {clientesLigado && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          aplicar(funil.id, { is_client_pipeline: !funil.is_client_pipeline })
                        }
                        disabled={ocupado}
                        data-testid={`clientes-${funil.id}`}
                      >
                        <Check size={16} className="mr-1" aria-hidden />{" "}
                        {funil.is_client_pipeline
                          ? t("Stop being the client pipeline")
                          : t("Client pipeline")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setErro(null);
                        setArquivando({ id: funil.id, erro: null });
                      }}
                      disabled={ocupado}
                      data-testid={`arquivar-${funil.id}`}
                    >
                      <Archive size={16} className="mr-1" aria-hidden /> {t("Archive")}
                    </Button>
                  </div>
                )}
              </div>

              {erroDaLinha && (
                <p className="text-sm leading-relaxed text-destructive" data-testid={`erro-${funil.id}`}>
                  {erroDaLinha}
                </p>
              )}

              {arquivandoAqui && (
                <Card className="space-y-3 p-4" data-testid={`arquivar-painel-${funil.id}`}>
                  {arquivandoAqui.erro ? (
                    // A recusa da rota, INTEIRA: é ela que diz qual formulário ou
                    // automação está no caminho, e o que fazer antes de tentar de novo.
                    <p className="text-sm leading-relaxed" data-testid={`arquivar-erro-${funil.id}`}>
                      {arquivandoAqui.erro}
                    </p>
                  ) : (
                    <p className="text-sm leading-relaxed">
                      {t("Archive")} «{funil.name}»?{" "}
                      {t(
                        "It leaves this list and stops receiving new deals. The history stays saved, and nothing is deleted.",
                      )}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => pedirArquivamento(funil.id, false)}
                      disabled={ocupado}
                      data-testid={`arquivar-confirmar-${funil.id}`}
                    >
                      {t("Archive")}
                    </Button>
                    {/* Excluir de vez só passa no funil que NUNCA recebeu negócio.
                        A tela não sabe disso antes de perguntar — e não precisa
                        saber: a rota recusa explicando, e a explicação aparece
                        aqui mesmo. Fazer a tela adivinhar exigiria uma segunda
                        contagem, que discordaria da do servidor. */}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => pedirArquivamento(funil.id, true)}
                      disabled={ocupado}
                      data-testid={`excluir-${funil.id}`}
                    >
                      {t("Delete permanently")}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setArquivando(null)} disabled={ocupado}>
                      {t("Cancel")}
                    </Button>
                  </div>
                </Card>
              )}
            </li>
          );
        })}
      </ul>

      {gavetaDeArquivados}

      {/*
        SEMPRE visível, e não só quando não há funil de clientes marcado: a regra
        de roteamento é invisível por natureza — ninguém descobre, olhando o
        quadro, por que um card nasceu num funil e não no outro. Dizer o que
        acontece nos DOIS estados é o caminho visível de falha do invariante 6,
        e custa uma linha de texto em vez de uma consulta.

        Com a regra desligada, o rodapé é a PORTA para ela: diz onde se liga.
      */}
      {clientesLigado ? (
        <p className="mt-4 text-xs text-muted-foreground" data-testid="funis-rodape-clientes">
          {t(
            "Anyone who already has an appointment scheduled enters through the client pipeline. Without a pipeline marked, they enter through the default one.",
          )}
        </p>
      ) : (
        <p className="mt-4 text-xs text-muted-foreground" data-testid="funis-rodape-clientes">
          {t(
            "To separate out who's already a client, turn on “Clients by calendar” in Settings › Appointment types. While it's off, every new contact enters through the default pipeline.",
          )}{" "}
          <Link href="/app/settings/tenant/agenda" className="underline" data-testid="funis-rodape-ligar">
            {t("Open Appointment types")}
          </Link>
        </p>
      )}
    </div>
  );
}
