"use client";

/**
 * O cartão "Jev — decisões rápidas", no painel de provedores.
 *
 * O Jev não conversa com o cliente — só decide coisas pequenas, e hoje só uma:
 * se o cliente está irritado. Por isso ele não aparece no "Modelo padrão" nem
 * no seletor de cada ponto (escolhido ali, todo atendimento morreria), e ganha
 * este cartão, que leva quem nunca ouviu falar dele da chave até os números:
 * pegar a chave, colar, testar, concordar com o envio para fora do país, ligar,
 * comparar com a IA de sempre e, só então, deixá-lo decidir.
 *
 * Os dados vêm de `GET /api/v1/ai/jev`; o estado mostrado é derivado deles, e
 * nunca guardado aqui, para a tela não discordar da rota que o worker obedece.
 *
 * Ligado, ele lista as TAREFAS (`lib/ai/decisao/tarefas.ts`), cada uma com o
 * seu estado e o seu "Deixar o Jev decidir": deixar decidir o clima não é
 * deixar decidir a tarefa seguinte.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { AddCredentialDialog } from "@/app/app/ai/credentials/_components/AddCredentialDialog";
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
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { descreverErroDeValidacao } from "@/lib/ai/credenciais/erro-de-validacao";
import type { EstadoDaTarefa } from "@/lib/ai/decisao/config";
import { PROVEDOR_DO_JEV } from "@/lib/ai/decisao/credencial";
import type { OrigemDoJev } from "@/lib/ai/decisao/origem";
import { ROTEADOR_SOB_DEMANDA, ROTEADOR_SOB_DEMANDA_SEM_IA, TAREFA_DO_CLIMA, TAREFAS_DO_JEV, tarefaPodeDecidir } from "@/lib/ai/decisao/tarefas";
import { O_QUE_FAZER_DO_JEV } from "@/lib/ai/decisao/textos";
import type { ProvedorComChave } from "@/lib/ai/pontos/provedores";

/** O corpo de `GET /api/v1/ai/jev` (`app/api/v1/ai/jev/route.ts`). */
export interface DadosDoJev {
  provedor: { rotulo: string; quandoUsar: string; ondePegarAChave: string; prefixoDaChave: string };
  chave: {
    existe: boolean;
    validada: boolean;
    credencial_id: string | null;
    rotulo: string | null;
    erro_de_validacao: string | null;
  };
  config: {
    ligado: boolean;
    modo: "observacao" | "decide";
    modo_roteador?: "comparacao" | "sob_demanda";
    aceite: { em: string; por: string } | null;
  };
  tarefas: Array<{ id: string; rotulo: string; oQueOJevFaz: string }>;
  /**
   * O estado de cada tarefa, como a rota o resolve. Ausente na resposta da
   * imagem anterior (a página aberta durante um rollback): nela a única tarefa
   * é o clima, e o estado dele é o `modo`.
   */
  por_tarefa?: TarefaNoCartao[];
  tem_ia_de_sempre: boolean;
  /**
   * A IA de sempre do ROTEADOR, a mesma pergunta que o turno faz antes de deixar
   * o Jev rotear sozinho (`temIaDeSempre`). Ausente (imagem anterior) vale `false`:
   * sem saber, o cartão não oferece o modo que dispensaria a reserva.
   */
  roteador_tem_ia_de_sempre?: boolean;
  numeros: {
    dias: number;
    decisoes: number;
    /** `null` quando nenhuma medição tem preço conhecido. */
    custo_cents: number | null;
    /** Alguma medição veio de uma versão sem preço na tabela: a soma é parcial. */
    custo_incompleto: boolean;
    latencia_media_ms: number | null;
    reservas: number;
    /** Conversas em que a nota do Jev ficou abaixo do corte da passagem para humano. */
    irritados: number;
    observacao: {
      dias: number;
      comparadas: number;
      concordaram: number;
      /** Só a manipulação: em quantas das comparadas SÓ o Jev deu o alerta forte. */
      so_o_jev_alto?: number;
      /** Só o clima: a conta usou as N mensagens mais recentes, não o período inteiro. */
      teto_da_amostra?: number;
    };
  };
  /** `tarefa`: o rótulo da tarefa que falhou. Ausente na imagem anterior. */
  ultima_falha: { motivo: string | null; em: string; tarefa?: string | null } | null;
  /**
   * DE ONDE O JEV RESPONDE hoje (`@/lib/ai/decisao/origem`): a TypeSafe direto,
   * ou via OpenRouter. Ausente na resposta da imagem anterior (a página aberta
   * durante um rollback) e vale o caminho de sempre — TypeSafe direto, que é o
   * único que aquela imagem conhece.
   */
  origem?: OrigemDoJev;
  /**
   * O que a empresa já tem na OpenRouter, para o cartão oferecer REAPROVEITAR
   * em vez de exigir uma chave TypeSafe separada. `disponivel` é a credencial
   * OpenRouter validada da empresa; `rotulo` é o nome que ela deu à credencial.
   * Ausente na imagem anterior: sem ele, não se oferece nada.
   */
  openrouter?: { disponivel: boolean; rotulo: string | null };
  pode_editar: boolean;
}

export interface TarefaNoCartao {
  id: string;
  ponto: string | null;
  rotulo: string;
  oQueFaz: string;
  estado: EstadoDaTarefa;
  /** O estado em que ela fica se o Jev for ligado agora. Ausente, o clima volta pelo `modo`. */
  ao_ligar?: EstadoDaTarefa;
  /** Começou sozinha e ninguém escolheu nada ainda. */
  novo: boolean;
  /**
   * A concordância dela com a IA de sempre nos últimos dias. Ausente na
   * resposta da imagem anterior: lá só o clima a tinha, em `numeros.observacao`.
   */
  observacao?: Concordancia | null;
  /**
   * Só as tarefas em cascata, que o Jev responde onde a regra de hoje disse não:
   * em quantas MENSAGENS ele percebeu o pedido que ela não reconheceu, e as
   * conversas das mais recentes (o endereço já vem pronto da rota). Ausente na
   * imagem anterior.
   */
  percebidos?: { dias: number; mensagens: number; conversas: Array<{ href: string; em: string }> } | null;
  /**
   * A camada de segurança que ela acompanha está desligada para a empresa: o
   * turno não pergunta, e ela não roda em estado nenhum. Ausente na imagem anterior.
   */
  sem_camada?: boolean;
  /**
   * A do roteador numa empresa sem roteador de intenção ativo: o turno não
   * escolhe agente, e ela não tem o que comparar. Ausente na imagem anterior.
   */
  sem_roteador?: boolean;
  /**
   * As de pedido numa empresa em que o atendimento automático não roda em
   * número nenhum: ninguém no ar sem pausa, ou o atendimento com um sistema de
   * fora. O worker só as pergunta onde ele roda. Ausente na imagem anterior.
   */
  sem_atendente?: "externo" | "ninguem_no_ar" | null;
  /**
   * A do follow-up numa empresa sem follow-up publicado com o passo
   * "Classificar (IA)": ninguém lê a resposta do cliente, e ela não tem o que
   * comparar. Ausente na imagem anterior.
   */
  sem_fluxo?: boolean;
}

/** Algo fora do Jev a impede de rodar em qualquer estado — a camada, o roteador, quem atende ou o fluxo. */
const parada = (t: TarefaNoCartao) =>
  t.sem_camada === true ||
  t.sem_roteador === true ||
  t.sem_fluxo === true ||
  (t.sem_atendente !== undefined && t.sem_atendente !== null);

/** A tarefa pode rodar agora — não está desligada nem parada. */
const roda = (t: TarefaNoCartao) => t.estado !== "desligada" && !parada(t);

type Concordancia = DadosDoJev["numeros"]["observacao"];

/** A concordância da tarefa — a do clima ainda vem em `numeros` na imagem anterior. */
function concordanciaDa(tarefa: TarefaNoCartao, d: DadosDoJev): Concordancia | null {
  return tarefa.observacao ?? (tarefa.id === TAREFA_DO_CLIMA.id ? d.numeros.observacao : null);
}

/**
 * Como a tarefa volta ao ligar o Jev (`ao_ligar`, da rota). Na resposta da
 * imagem anterior só o clima existe, pelo `modo` — que sozinho mentia: o clima
 * desligado guarda o `modo` de antes, e o cartão prometia "volta decidindo".
 */
function estadoAoLigar(tarefa: TarefaNoCartao, d: DadosDoJev): EstadoDaTarefa {
  if (tarefa.ao_ligar) return tarefa.ao_ligar;
  if (tarefa.id === TAREFA_DO_CLIMA.id) return d.config.modo === "decide" ? "decidindo" : "observando";
  return "observando";
}

function tarefasDoCartao(d: DadosDoJev): TarefaNoCartao[] {
  if (d.por_tarefa) return d.por_tarefa;
  return [
    {
      id: TAREFA_DO_CLIMA.id,
      ponto: TAREFA_DO_CLIMA.ponto,
      rotulo: TAREFA_DO_CLIMA.rotulo,
      oQueFaz: TAREFA_DO_CLIMA.oQueFaz,
      estado: d.config.modo === "decide" ? "decidindo" : "observando",
      novo: false,
    },
  ];
}

/**
 * O corpo do PATCH que põe a tarefa num estado. O clima muda pelo `modo`, o
 * nome da onda 1: com a página aberta durante um rollback, a imagem anterior
 * entende o pedido — e `{ tarefa: "clima" }` chegaria ao mesmo lugar nesta.
 * Pausar não tem nome no `modo`, e vai sempre por `tarefa`.
 */
function corpoDaMudanca(tarefa: TarefaNoCartao, estado: EstadoDaTarefa) {
  if (tarefa.id === TAREFA_DO_CLIMA.id && estado !== "desligada") {
    return { modo: estado === "decidindo" ? "decide" : "observacao" };
  }
  return { tarefa: tarefa.id, estado };
}

type Estado =
  | "sem_chave"
  | "chave_nao_validada"
  | "pronto"
  | "observando"
  | "decidindo"
  | "sozinho"
  | "em_pausa"
  | "parado";

function estadoDoJev(d: DadosDoJev): Estado {
  if (d.config.ligado) {
    // Ligado sem chave que passou no teste, o Jev não mede nada (o worker só
    // usa chave validada). Um selo "Decidindo" aqui afirmaria o contrário.
    if (!d.chave.validada) return "parado";
    // Pelo estado de cada TAREFA, e não pelo `modo`: o clima desligado sozinho
    // guarda o `modo` de antes, e um "Observando" aqui afirmaria que ele mede.
    const tarefas = tarefasDoCartao(d);
    const clima = tarefas.find((t) => t.id === TAREFA_DO_CLIMA.id);
    // Sem a IA de sempre não há com quem comparar nem quem cubra: o worker
    // deixa o Jev decidir o clima qualquer que seja o estado — menos desligado.
    if (!d.tem_ia_de_sempre && clima && clima.estado !== "desligada") return "sozinho";
    // A tarefa parada pela camada não mede nada: não faz o cartão observar nem decidir.
    const rodando = tarefas.filter(roda);
    if (rodando.some(decide)) return "decidindo";
    if (rodando.length > 0) return "observando";
    return "em_pausa";
  }
  if (!d.chave.existe) return "sem_chave";
  if (!d.chave.validada) return "chave_nao_validada";
  return "pronto";
}

/**
 * "Decidindo" com uma tarefa ainda só observando. O selo e a frase do cartão
 * inteiro não podem falar por todas: o clima observando com a manipulação
 * decidindo é o caminho natural depois do selo "Novo" e de um clique.
 */
function decideEmParte(d: DadosDoJev): boolean {
  return tarefasDoCartao(d).some((t) => roda(t) && !decide(t));
}

/**
 * A tarefa no registro: é dela a frase do "Decide" (`aoDecidir`,
 * `aoDecidirNoPonto`) — o que decidir quer dizer muda de uma tarefa para outra.
 */
const doRegistro = (tarefaId: string) => TAREFAS_DO_JEV.find((x) => x.id === tarefaId);

/**
 * A tarefa em cascata não decide nada no lugar da regra de hoje: o estado
 * `decidindo` dela abre um aviso na Central, e a tela o chama "Avisar a
 * equipe" — nunca "Deixar o Jev decidir", que prometeria passar a conversa ou
 * bloquear o contato.
 */
const avisaAEquipe = (tarefaId: string) => doRegistro(tarefaId)?.familia === "cascata";

/**
 * A tarefa oferece "Deixar o Jev decidir" (ou "Avisar a equipe")? A que só
 * observa nesta versão, não — e a rota recusaria o pedido. Uma tarefa que esta
 * página não conhece (de uma versão mais nova) segue com o botão, como antes.
 */
const podeDecidir = (tarefaId: string) => {
  const registro = doRegistro(tarefaId);
  return registro === undefined || tarefaPodeDecidir(registro);
};

/**
 * A tarefa DECIDE algo no lugar do mecanismo de hoje. A em cascata, avisando a
 * equipe, não: o cliente não sente nada, e o estado do cartão inteiro (selo,
 * frase, texto de antes de ligar) a conta como quem não decide. Só a linha
 * dela diz "Avisa a equipe".
 */
const decide = (t: TarefaNoCartao) => t.estado === "decidindo" && !avisaAEquipe(t.id);

/**
 * As tarefas que rodam, pela família: as que o Jev compara com a IA de sempre,
 * e as em cascata, que só contam as mensagens com um pedido que a regra de hoje
 * não reconheceu (e, em "Avisar a equipe", abrem aviso). A frase do cartão não
 * pode falar de comparar nem da "sua IA de sempre" quando só estas rodam.
 */
function oQueRoda(d: DadosDoJev): { comparam: number; daParaDeixarDecidir: boolean; cascata: number; avisando: boolean } {
  const rodando = tarefasDoCartao(d).filter(roda);
  const cascata = rodando.filter((t) => avisaAEquipe(t.id));
  const comparam = rodando.filter((t) => !avisaAEquipe(t.id));
  return {
    comparam: comparam.length,
    // Com todas as que comparam só observando sem como decidir (a do
    // follow-up), "antes de deixar o Jev decidir" prometeria um botão que não há.
    daParaDeixarDecidir: comparam.some((t) => podeDecidir(t.id)),
    cascata: cascata.length,
    avisando: cascata.some((t) => t.estado === "decidindo"),
  };
}

/** A frase do cartão observando — verdadeira para o que de fato roda. */
function fraseObservando(d: DadosDoJev, t: (texto: string) => string): string {
  const r = oQueRoda(d);
  if (r.comparam === 0) {
    return r.avisando
      ? t("Observing — Jev counts the messages in which the client makes a request that today's rule didn't recognize, and notifies the team in the Notification center. It decides nothing in the conversation.")
      : t("Observing — Jev only counts the messages in which the client makes a request that today's rule didn't recognize. Nothing changes in the conversation.");
  }
  if (!r.daParaDeixarDecidir) {
    if (r.cascata === 0) return t("Observing — your usual AI decides, and Jev is only compared with it.");
    return r.avisando
      ? t("Observing — where Jev compares, your usual AI decides, and Jev is only compared with it. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.")
      : t("Observing — where Jev compares, your usual AI decides, and Jev is only compared with it. For client requests, it only counts the messages in which today's rule didn't recognize the request.");
  }
  if (r.cascata === 0) return t("Observing — your usual AI still decides. Compare the two before letting Jev decide.");
  return r.avisando
    ? t("Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.")
    : t("Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it only counts the messages in which today's rule didn't recognize the request.");
}

/** A frase do cartão decidindo: "em parte" nomeia também quem só avisa a equipe. */
function fraseDecidindo(d: DadosDoJev, t: (texto: string) => string): string {
  if (!decideEmParte(d)) return t("Deciding — each task below says what Jev decides in it.");
  return oQueRoda(d).avisando
    ? t("Partly deciding — each task below says whether Jev decides, only observes, or notifies the team in it.")
    : t("Deciding in part — each task below says whether Jev decides or only observes in it.");
}

/**
 * Como o Jev está no ponto `pontoId`, para a linha do cartão do ponto — pelo
 * estado da tarefa dele. Decidindo, a linha é a da tarefa (`aoDecidirNoPonto`):
 * "o modelo abaixo é a reserva" só é verdade no clima.
 */
/**
 * O modo do roteador que VALE: sob demanda só onde a empresa tem a IA de sempre
 * (decisão B do doc 89). Sem ela o turno compara, e o cartão diz o mesmo.
 */
function roteadorSobDemanda(d: DadosDoJev): boolean {
  return d.config.modo_roteador === "sob_demanda" && d.roteador_tem_ia_de_sempre === true;
}

/** A origem que a resposta diz — ausente (imagem anterior) é o caminho de sempre. */
const origemDoCartao = (d: DadosDoJev): OrigemDoJev => d.origem ?? "typesafe";

/**
 * O provedor da credencial que ESTA origem consome (`lib/ai/decisao/origem`): a
 * chave do Jev na TypeSafe, ou a credencial OpenRouter da empresa. É o que a
 * frase de recusa e o diálogo de colar a chave precisam saber para apontar a
 * conta certa — via OpenRouter, "cadastre na TypeSafe" pediria a coisa errada.
 */
const provedorDaCredencialDoCartao = (d: DadosDoJev): ProvedorComChave =>
  origemDoCartao(d) === "openrouter" ? "openrouter" : PROVEDOR_DO_JEV;

export function jevNoPonto(
  d: DadosDoJev | null,
  pontoId: string,
): "observacao" | "sozinho" | { decide: string } | null {
  if (!d?.config.ligado || !d.chave.validada) return null;
  const tarefa = tarefasDoCartao(d).find((t) => t.ponto === pontoId);
  if (!tarefa || !roda(tarefa)) return null;
  // A IA de sempre é a do clima (`tem_ia_de_sempre`), e só o clima decide sem ela (DEC-012 #5).
  if (!d.tem_ia_de_sempre && tarefa.id === TAREFA_DO_CLIMA.id) return "sozinho";
  if (tarefa.estado !== "decidindo") return "observacao";
  const frase = tarefa.id === "roteador" && roteadorSobDemanda(d)
    ? ROTEADOR_SOB_DEMANDA : doRegistro(tarefa.id)?.aoDecidirNoPonto;
  return frase === undefined ? null : { decide: frase };
}

type Resposta = { data?: DadosDoJev; error?: { message?: string } };

/**
 * Uma leitura da rota. A recusa dela já vem escrita para leigo; o que o
 * navegador diz numa falha de rede ("Failed to fetch") é inglês e não diz nada,
 * e um corpo sem mensagem (proxy) não tem o que mostrar além do fato.
 */
async function buscarDadosDoJev(
  t: (texto: string) => string,
): Promise<{ dados: DadosDoJev } | { erro: string }> {
  try {
    const res = await fetch("/api/v1/ai/jev");
    const json = (await res.json().catch(() => null)) as Resposta | null;
    if (res.ok && json?.data) return { dados: json.data };
    return { erro: json?.error?.message ? t(json.error.message) : t("Couldn't load the card right now.") };
  } catch {
    return { erro: t("Couldn't reach the server. Check your internet connection and try again.") };
  }
}

/** Carrega o cartão. Mora no painel porque o cartão do ponto também o lê. */
export function useDadosDoJev() {
  const t = useT();
  const [dados, setDados] = useState<DadosDoJev | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const aplicar = useCallback((r: { dados: DadosDoJev } | { erro: string }) => {
    if ("erro" in r) {
      setErro(r.erro);
      return;
    }
    setErro(null);
    setDados(r.dados);
  }, []);

  const recarregar = useCallback(async () => aplicar(await buscarDadosDoJev(t)), [aplicar, t]);

  useEffect(() => {
    // A primeira leitura resolve DEPOIS do efeito (nada de setState no corpo
    // dele), e a resposta de um cartão já desmontado é descartada.
    let vivo = true;
    void buscarDadosDoJev(t).then((r) => {
      if (vivo) aplicar(r);
    });
    return () => {
      vivo = false;
    };
  }, [aplicar, t]);

  return { dados, erro, recarregar };
}

export function CartaoDoJev({
  dados,
  erro,
  recarregar,
}: {
  dados: DadosDoJev | null;
  erro: string | null;
  recarregar: () => Promise<void>;
}) {
  const t = useT();

  if (erro) {
    return (
      <Card className="mb-6 border-destructive/40 p-4" data-testid="cartao-do-jev">
        <h2 className="text-base font-semibold">{t("Couldn't load Jev's card")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{erro}</p>
        <Button className="mt-3" size="sm" variant="outline" onClick={() => void recarregar()}>
          {t("Try again")}
        </Button>
      </Card>
    );
  }
  // Sem esqueleto: o cartão entra pronto, e o resto do painel não espera por ele.
  if (!dados) return null;

  const estado = estadoDoJev(dados);
  const ligado = dados.config.ligado;

  return (
    <Card className="mb-6 p-4" data-testid="cartao-do-jev" data-estado={estado}>
      {/* No celular o selo desce para baixo do título e a descrição ocupa a
          largura toda: lado a lado, o selo espremia o texto numa coluna
          estreita (medido a 375 px). Do `sm` para cima, selo à direita. */}
      <div className="grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto]">
        <h2 className="text-base font-semibold">{t("Jev — quick decisions")}</h2>
        <div className="sm:col-start-2 sm:row-start-1">
          <SeloDoEstado estado={estado} emParte={estado === "decidindo" && decideEmParte(dados)} />
        </div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t(dados.provedor.quandoUsar)}</p>
      </div>

      {/* DEC-012 #2: quem é da área da saúde manda dado sensível (LGPD), e o
          contrato da TypeSafe precisa cobrir isso. O produto não guarda o nicho
          como categoria, então o aviso aparece para todos em forma condicional.
          A ida para os EUA já está no consentimento, mais abaixo. */}
      <p className="mt-3 rounded-md bg-warning-bg p-3 text-sm text-warning-fg" data-testid="jev-aviso-area-saude">
        {t(
          "If your company is in healthcare: the messages Jev reads may contain health data, which the LGPD treats as sensitive. Before turning it on, check with whoever handles the company's LGPD whether the TypeSafe contract covers that kind of data.",
        )}
      </p>

      {/* Depois de colar a chave nada confirmava que ela FUNCIONA: esta linha é
          o resultado do teste, dito em palavras (o ✓ é enfeite). O nome do
          provedor acompanha a origem: via OpenRouter, quem conferiu foi a
          OpenRouter, e a chave é a mesma da conversa. */}
      {dados.chave.validada && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-success-fg" data-testid="jev-chave-conferida">
          <span aria-hidden>✓</span>
          {origemDoCartao(dados) === "openrouter"
            ? t("Key verified at OpenRouter")
            : t("Key verified with TypeSafe")}
        </p>
      )}

      <DeOndeResponde dados={dados} recarregar={recarregar} />

      {estado === "sem_chave" && <SemChave dados={dados} recarregar={recarregar} />}

      {/* Também com o Jev ligado: chave girada para uma que não passa, ou
          desativada, deixa-o mudo, e é aqui que a pessoa descobre por quê. */}
      {!dados.chave.validada && (dados.chave.existe || ligado) && (
        <ProblemaDaChave dados={dados} recarregar={recarregar} />
      )}

      {estado === "pronto" && <ProntoParaLigar dados={dados} recarregar={recarregar} />}

      {/* A falta da IA principal NÃO é avisada aqui: o topo da página já a
          avisa, e a linha de estado ("Decidindo sozinho — …") explica o efeito
          no Jev. Repetida dentro do cartão, com o Jev funcionando, lia-se como
          erro dele. */}

      {ligado && <Ligado dados={dados} estado={estado} recarregar={recarregar} />}

      {!dados.pode_editar && estado !== "sem_chave" && (
        <p className="mt-3 text-xs text-muted-foreground">{t("Only those who administer the company can change Jev.")}</p>
      )}
    </Card>
  );
}

function SeloDoEstado({ estado, emParte }: { estado: Estado; emParte: boolean }) {
  const t = useT();
  if (estado === "observando") return <Badge variant="info">{t("Observing")}</Badge>;
  if (estado === "decidindo") return <Badge variant="success">{emParte ? t("Decides partly") : t("Deciding")}</Badge>;
  if (estado === "sozinho") return <Badge variant="warning">{t("Deciding on its own")}</Badge>;
  if (estado === "parado") return <Badge variant="warning">{t("Stopped")}</Badge>;
  if (estado === "em_pausa") return <Badge variant="neutral">{t("Paused")}</Badge>;
  return <Badge variant="neutral">{t("Off")}</Badge>;
}

/**
 * DE ONDE O JEV RESPONDE (`lib/ai/decisao/origem`).
 *
 * O Jev é o mesmo modelo nos dois caminhos, e o que muda é o ENDEREÇO, o NOME do
 * modelo e a CHAVE: a TypeSafe direto, com uma chave só para ele, ou via
 * OpenRouter, reaproveitando a credencial OpenRouter que a empresa já cadastrou
 * para a conversa — sem segunda conta e sem segunda chave (issue #2947).
 *
 * A troca é um PATCH com `origem`, e a rota só a aceita com a credencial da
 * origem nova já validada: sem isto, trocar para OpenRouter numa empresa sem
 * chave de lá deixaria o Jev mudo. A recusa da rota já vem escrita para leigo, e
 * é ela que explica o que falta.
 */
function DeOndeResponde({ dados, recarregar }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const { mudar, enviando } = useMudarOJev(recarregar);
  const origem = origemDoCartao(dados);
  const podeReaproveitar = dados.openrouter?.disponivel === true;
  // O aceite gravado nomeava só a TypeSafe AI: ir para a OpenRouter pede o
  // aceite de novo antes do PATCH (a rota recusa sem ele).
  const [confirmandoOpenRouter, setConfirmandoOpenRouter] = useState(false);
  const [concordo, setConcordo] = useState(false);
  const escolher = (nova: string) => {
    if (nova === "openrouter" && dados.config.aceite !== null) {
      setConcordo(false);
      setConfirmandoOpenRouter(true);
      return;
    }
    setConfirmandoOpenRouter(false);
    void mudar({ origem: nova }, t("Jev source saved."));
  };

  return (
    <div className="mt-4 space-y-1" data-testid="jev-origem">
      <label htmlFor="jev-origem-escolha" className="block text-xs font-medium">
        {t("Where Jev answers from")}
      </label>
      <select
        id="jev-origem-escolha"
        className="block w-full max-w-md rounded-md border bg-background p-2 text-sm"
        value={confirmandoOpenRouter ? "openrouter" : origem}
        disabled={!dados.pode_editar || enviando}
        onChange={(e) => escolher(e.target.value)}
      >
        <option value="typesafe">{t("TypeSafe AI (own key)")}</option>
        <option value="openrouter">{t("OpenRouter (reuses the OpenRouter credential)")}</option>
      </select>
      {confirmandoOpenRouter && (
        <div className="max-w-2xl rounded-md border border-border p-3 text-sm" data-testid="jev-origem-aceite">
          <div className="flex items-start gap-2">
            <input
              id="jev-origem-aceite"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
              checked={concordo}
              onChange={(e) => setConcordo(e.target.checked)}
            />
            <label htmlFor="jev-origem-aceite" className="text-sm">
              {t(
                "I agree to sending each customer message, one at a time and without the rest of the conversation, to TypeSafe AI, through OpenRouter, in the United States.",
              )}
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!concordo || enviando}
              onClick={() => {
                setConfirmandoOpenRouter(false);
                void mudar({ origem: "openrouter", aceite_lgpd: true }, t("Jev source saved."));
              }}
            >
              {t("Switch to OpenRouter")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmandoOpenRouter(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      )}
      {origem === "openrouter" ? (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="jev-origem-openrouter">
          {podeReaproveitar
            ? t(
                "Jev answers through OpenRouter using this company's OpenRouter credential — the same key as the conversation, with no second account and no second key.",
              )
            : t(
                "For Jev to answer through OpenRouter, add the OpenRouter key in Credentials. It's the same key your conversation AI uses.",
              )}
        </p>
      ) : (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="jev-origem-typesafe">
          {t("Jev answers directly on TypeSafe AI, with its key added in Credentials.")}
        </p>
      )}
      {podeReaproveitar && origem === "typesafe" && (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="jev-origem-pode-reaproveitar">
          {t("This company already has a verified OpenRouter credential: Jev can use it without adding a new key.")}
        </p>
      )}
    </div>
  );
}

function SemChave({ dados, recarregar }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const [colando, setColando] = useState(false);
  const pelaOpenRouter = origemDoCartao(dados) === "openrouter";

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button asChild size="sm" variant="outline">
        <a href={dados.provedor.ondePegarAChave} target="_blank" rel="noreferrer">
          {pelaOpenRouter ? t("Get the key at OpenRouter") : t("Get the key from TypeSafe")}
        </a>
      </Button>
      {dados.pode_editar ? (
        <>
          <Button size="sm" onClick={() => setColando(true)}>
            {t("Paste the key")}
          </Button>
          <AddCredentialDialog
            open={colando}
            onOpenChange={setColando}
            providerInicial={provedorDaCredencialDoCartao(dados)}
            aoSalvar={() => {
              void recarregar();
              // O teste da chave roda depois da resposta (ver a rota de criar), com
              // teto de 5 s: as releituras pegam o resultado sem a pessoa
              // recarregar a tela, até no teste mais lento.
              setTimeout(() => void recarregar(), 3000);
              setTimeout(() => void recarregar(), 8000);
            }}
          />
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("Only those who administer the company can paste the key and turn on Jev.")}
        </p>
      )}
      {/* O Jev é pago à parte, numa conta da TypeSafe: sem esta frase a pessoa
          só descobria o crédito pela falha. Via OpenRouter, quem cobra é a
          OpenRouter, pela chave que a empresa já tem — e a frase muda. */}
      <p className="w-full text-xs text-muted-foreground" data-testid="jev-como-pegar-a-chave">
        {pelaOpenRouter ? (
          t(
            "You don't need a second account: Jev via OpenRouter uses this company's OpenRouter credential, and OpenRouter itself bills the usage. The key starts with",
          )
        ) : (
          t(
            "To get the key, you create an account on TypeSafe AI and add credit: each message measured costs a fraction of a cent, charged there. The key starts with",
          )
        )}{" "}
        <span className="font-mono">{dados.provedor.prefixoDaChave}</span>
      </p>
    </div>
  );
}

function ProblemaDaChave({ dados, recarregar }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const [testando, setTestando] = useState(false);
  // O nome na frase de recusa acompanha a origem: via OpenRouter, quem recusou
  // foi a OpenRouter (issue #2947) — dizer "a TypeSafe recusou" à chave errada
  // mandaria a pessoa conferir a conta errada.
  const pelaOpenRouter = origemDoCartao(dados) === "openrouter";
  const erro = descreverErroDeValidacao(dados.chave.erro_de_validacao, provedorDaCredencialDoCartao(dados));
  const motivo = !dados.chave.existe
    ? t("Jev is turned on, but without an active key: in the meantime, it doesn’t measure anything.")
    : !dados.chave.erro_de_validacao
      ? dados.pode_editar
        ? t("The key is being tested. If this message doesn’t disappear in a few seconds, click “Test again”.")
        : t("The key is being tested. If this message doesn't go away in a few seconds, reload the page.")
      : erro.generico
        ? t("Couldn't test the key. Try again in a moment.")
        : t(erro.frase);

  async function testar() {
    setTestando(true);
    try {
      const res = await fetch(`/api/v1/ai/credentials/${dados.chave.credencial_id}/revalidate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { validated_at: string | null };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        toast.error(
          json?.error?.message
            ? t(json.error.message)
            : t("Couldn't test the key right now. Try again in a moment."),
        );
      }
      else if (json?.data?.validated_at) toast.success(t("The key passed the test."));
      else toast.error(t("The key did not pass the test."));
      await recarregar();
    } catch {
      toast.error(t("couldn't reach the server"));
    } finally {
      setTestando(false);
    }
  }

  return (
    <div className="mt-4 rounded-md bg-warning-bg p-3 text-sm text-warning-fg" data-testid="jev-chave">
      {/* O código cru fica no `title`, para quem for investigar — nunca na frase. */}
      <p title={dados.chave.erro_de_validacao ?? undefined}>{motivo}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {dados.pode_editar && dados.chave.credencial_id && (
          <Button size="sm" variant="outline" disabled={testando} onClick={() => void testar()}>
            {testando ? t("Testing…") : t("Test again")}
          </Button>
        )}
        {/* "Gere uma nova" precisa de caminho: a chave recusada leva ao provedor
            DA ORIGEM — via OpenRouter, à OpenRouter. */}
        {erro.chaveErrada && (
          <a
            className="text-xs underline underline-offset-4"
            href={dados.provedor.ondePegarAChave}
            target="_blank"
            rel="noreferrer"
          >
            {pelaOpenRouter ? t("Get a new key at OpenRouter") : t("Get a new key on TypeSafe")}
          </a>
        )}
        <Link className="text-xs underline underline-offset-4" href="/app/ai/credentials">
          {t("Change the key in Credentials")}
        </Link>
      </div>
    </div>
  );
}

/** Um PATCH na rota do Jev, com o aviso de volta e a releitura do cartão. */
function useMudarOJev(recarregar: () => Promise<void>) {
  const t = useT();
  const [enviando, setEnviando] = useState(false);

  async function mudar(corpo: Record<string, unknown>, sucesso: string) {
    setEnviando(true);
    try {
      const res = await fetch("/api/v1/ai/jev", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
        // A recusa da rota já vem escrita para leigo e no idioma de quem pediu.
        toast.error(json?.error?.message ? t(json.error.message) : t("couldn't save"));
        return;
      }
      toast.success(sucesso);
      await recarregar();
    } catch {
      toast.error(t("couldn't reach the server"));
    } finally {
      setEnviando(false);
    }
  }

  return { mudar, enviando };
}

function ProntoParaLigar({ dados, recarregar }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const { mudar, enviando } = useMudarOJev(recarregar);
  const [concordo, setConcordo] = useState(false);
  // O aceite é da empresa, e vale uma vez (D6): religar não pergunta de novo.
  const aceite = dados.config.aceite;
  const pedeAceite = aceite === null;
  // Cada tarefa diz como volta — a frase única de antes falava do clima como se
  // fosse o Jev inteiro, e errava quando as outras tarefas voltavam diferentes.
  const tarefas = tarefasDoCartao(dados).map((tarefa) => ({ tarefa, aoLigar: estadoAoLigar(tarefa, dados) }));
  const doClima = tarefas.find(({ tarefa }) => tarefa.id === TAREFA_DO_CLIMA.id);
  const climaSozinho = !dados.tem_ia_de_sempre && doClima !== undefined && doClima.aoLigar !== "desligada";
  const climaPausadoSemIa = !dados.tem_ia_de_sempre && doClima?.aoLigar === "desligada";
  // O que vai rodar ao ligar, pela família — a frase é verdadeira para isso,
  // como a do cartão ligado (`fraseObservando`): nos pedidos do cliente não há
  // IA de sempre nem o que comparar, e com só eles rodando a frase de comparar
  // era falsa por inteiro.
  const vaoRodar = tarefas.filter(({ tarefa, aoLigar }) => aoLigar !== "desligada" && !parada(tarefa));
  const comparam = vaoRodar.filter(({ tarefa }) => !avisaAEquipe(tarefa.id));
  const pedidos = vaoRodar.filter(({ tarefa }) => avisaAEquipe(tarefa.id));
  const algumaDecide = comparam.some(({ aoLigar }) => aoLigar === "decidindo");
  // As que vão só observar são todas das que não decidem nesta versão (a do
  // follow-up): "antes de deixar o Jev decidir" prometeria um botão que não há.
  const observam = comparam.filter(({ aoLigar }) => aoLigar === "observando");
  const observamSemPoderDecidir = observam.length > 0 && observam.every(({ tarefa }) => !podeDecidir(tarefa.id));
  const algumaPausada = tarefas.some(({ aoLigar }) => aoLigar === "desligada");

  return (
    <div className="mt-4 space-y-4">
      <div>
        <p className="text-sm font-medium">{t("What Jev will do")}</p>
        <ul className="mt-1 space-y-1 text-sm">
          {tarefas.map(({ tarefa, aoLigar }) => (
            <li key={tarefa.id} data-testid={`jev-ao-ligar-${tarefa.id}`}>
              <span className="font-medium">{t(tarefa.rotulo)}</span>{" "}
              <span className="text-xs text-muted-foreground">
                (
                {aoLigar === "desligada"
                  ? t("Paused")
                  : parada(tarefa)
                    ? t("Doesn't run")
                    : tarefa.id === TAREFA_DO_CLIMA.id && climaSozinho
                      ? t("Decides on its own")
                      : aoLigar === "decidindo"
                        ? avisaAEquipe(tarefa.id)
                          ? t("Notifies the team")
                          : t("Decides")
                        : t("Only observes")}
                )
              </span>
              <span className="text-muted-foreground"> — {t(tarefa.oQueFaz)}</span>
              {/* Antes de ligar também: "Não roda" sem o porquê deixava o leigo
                  sem saber o que fazer — é a primeira impressão de quem ainda
                  não publicou um agente. */}
              {aoLigar !== "desligada" && tarefa.sem_atendente === "ninguem_no_ar" && (
                <span className="text-muted-foreground" data-testid={`jev-ao-ligar-sem-atendente-${tarefa.id}`}>
                  {" "}
                  {t("Doesn't run right now: no automated agent is live — Jev is only asked where an agent would reply. Publish an agent on a number, or take an agent off pause, in Agents.")}
                </span>
              )}
              {aoLigar !== "desligada" && tarefa.sem_atendente === "externo" && (
                <span className="text-muted-foreground" data-testid={`jev-ao-ligar-sem-atendente-${tarefa.id}`}>
                  {" "}
                  {t("Doesn't run right now: this company's conversations are run by an outside system. Jev is only asked where an automated agent from here would reply.")}
                </span>
              )}
              {aoLigar !== "desligada" && tarefa.sem_fluxo === true && (
                <span className="text-muted-foreground" data-testid={`jev-ao-ligar-sem-fluxo-${tarefa.id}`}>
                  {" "}
                  {t("Doesn't run right now: no published follow-up has the “Classify (AI)” step with two or more outputs. Jev only reads the client's reply where your usual AI chooses between outputs — publish a flow with that step in Follow-ups.")}{" "}
                  <Link className="underline underline-offset-4" href="/app/ai/followups">
                    {t("Open follow-ups")}
                  </Link>
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground" data-testid="jev-ao-ligar">
          {climaSozinho
            ? t(
                "Without a main AI to measure the mood, Jev starts out deciding on its own for this task: there's no one to compare with and no one to cover for a failure of its own.",
              )
            : comparam.length === 0
              ? null
              : algumaDecide
                ? observamSemPoderDecidir
                  ? t(
                      "Where it decides, the choice you made before turning it off applies; where it only observes, your usual AI keeps deciding.",
                    )
                  : t(
                      "Where it decides, the choice you made before turning it off counts; where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.",
                    )
                : observamSemPoderDecidir
                  ? t("Where it only observes, your usual AI keeps deciding.")
                  : t(
                      "Where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.",
                    )}{" "}
          {pedidos.length > 0 &&
            (pedidos.some(({ aoLigar }) => aoLigar === "decidindo")
              ? t(
                  "For client requests, Jev counts the messages in which today's rule didn't recognize the request and notifies the team in the Notification center — it decides nothing in the conversation.",
                )
              : t(
                  "For client requests, Jev only counts the messages in which today's rule didn't recognize the request — nothing changes in the conversation.",
                ))}{" "}
          {algumaPausada &&
            t("Paused tasks stay that way: after turning on Jev, turn them back on in the list that appears here.")}{" "}
          {climaPausadoSemIa &&
            t("Without a main AI, the reactivated mood check goes back to deciding on its own: there's no one to compare with and no one to cover for a Jev failure.")}
        </p>
      </div>

      <div className="rounded-md border border-border p-3 text-sm">
        <p>
          {/* O aceite nomeia QUEM recebe: via OpenRouter a mensagem passa por ela antes da TypeSafe. */}
          {origemDoCartao(dados) === "openrouter"
            ? t(
                "When on, each message the customer sends goes to TypeSafe AI, through OpenRouter, in the United States, one at a time and without the rest of the conversation, for Jev to evaluate. Before it leaves, the system removes tax IDs (CPF), phone numbers and emails from the text. With Jev off, nothing is sent.",
              )
            : t(
                "When turned on, every message the client sends goes to TypeSafe AI, in the United States, one at a time and without the rest of the conversation, for Jev to evaluate. Before leaving, the system deletes the CPF, phone number, and email from the text. With Jev off, nothing is sent.",
              )}
        </p>
        {aceite === null ? (
          <div className="mt-3 flex items-start gap-2">
            <input
              id="jev-aceite"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
              checked={concordo}
              onChange={(e) => setConcordo(e.target.checked)}
              disabled={!dados.pode_editar}
            />
            <label htmlFor="jev-aceite" className="text-sm">
              {origemDoCartao(dados) === "openrouter"
                ? t(
                    "I agree to sending each customer message, one at a time and without the rest of the conversation, to TypeSafe AI, through OpenRouter, in the United States.",
                  )
                : t(
                    "I agree to sending each client message, one at a time and without the rest of the conversation, to TypeSafe AI, in the United States.",
                  )}
            </label>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            {t("Sending accepted by the company on")}{" "}
            {new Date(aceite.em).toLocaleDateString(tagDoIdioma)}.
          </p>
        )}
      </div>

      {dados.pode_editar && (
        <Button
          size="sm"
          disabled={enviando || (pedeAceite && !concordo)}
          onClick={() =>
            void mudar(pedeAceite ? { ligado: true, aceite_lgpd: true } : { ligado: true }, t("Jev was turned on."))
          }
        >
          {enviando ? t("Turning on…") : t("Turn on Jev")}
        </Button>
      )}
    </div>
  );
}

function Ligado({
  dados,
  estado,
  recarregar,
}: {
  dados: DadosDoJev;
  estado: Estado;
  recarregar: () => Promise<void>;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const { mudar, enviando } = useMudarOJev(recarregar);
  // A tarefa cujo "Deixar o Jev decidir" espera confirmação. Só decidir pede:
  // pausar e voltar a observar só tiram o Jev do caminho do cliente. Fechado, o
  // diálogo guarda a tarefa: o texto não some durante a animação de saída.
  const [aConfirmar, setAConfirmar] = useState<{ tarefa: TarefaNoCartao; aberto: boolean } | null>(null);
  const n = dados.numeros;

  // `cost_cents` é centavo de DÓLAR, e o Jev custa fração de centavo por
  // mensagem: com 2 casas a semana inteira mostraria "US$ 0,00".
  const usd = new Intl.NumberFormat(tagDoIdioma, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
  const segundos = new Intl.NumberFormat(tagDoIdioma, { maximumFractionDigits: 1 });
  const inteiro = new Intl.NumberFormat(tagDoIdioma);
  // Só com o Jev medindo de verdade a linha de cada tarefa mostra o estado e o
  // botão — e em pausa também, que é de onde se religa a tarefa desligada. E
  // decidindo sozinho: o clima decide sem reserva, mas as outras tarefas rodam
  // como sempre, e sem a linha delas a única saída de uma tarefa nova era
  // desligar o Jev inteiro.
  const rodando = estado === "observando" || estado === "decidindo" || estado === "em_pausa" || estado === "sozinho";
  const todasPausadas = tarefasDoCartao(dados).every((t) => t.estado === "desligada");
  const falha = dados.ultima_falha;
  const frasesDeFalha: Readonly<Record<string, string>> = O_QUE_FAZER_DO_JEV;
  const oQueFazer = falha?.motivo ? frasesDeFalha[falha.motivo] : undefined;

  return (
    <div className="mt-4 space-y-4">
      <p className="text-sm">
        {estado === "observando" && fraseObservando(dados, t)}
        {estado === "decidindo" && fraseDecidindo(dados, t)}
        {estado === "sozinho" &&
          t(
            "Deciding alone on mood — the company doesn’t yet have a main AI that measures mood, so Jev measures without a backup. The other tasks say below what they do.",
          )}
        {estado === "parado" &&
          t("On, but stopped: Jev only goes back to measuring once the key passes the test.")}
        {estado === "em_pausa" &&
          (todasPausadas
            ? t("On, but with all tasks paused: Jev doesn't measure anything until you turn one back on below.")
            : t(
                "On, but no task is running right now: Jev doesn't measure anything. See below what's missing on the ones that say “Doesn't run,” or turn a paused one back on.",
              ))}
      </p>

      {/* Uma linha por tarefa: o estado dela e o "Deixar o Jev decidir" dela.
          Com a chave parada, o selo do cartão já diz o estado de todas, e a
          linha não repete nem oferece o botão. Sem a IA de sempre, o clima
          decide sozinho e só se pausa; as outras seguem como sempre. */}
      <ul className="divide-y divide-border rounded-md border border-border" data-testid="jev-tarefas">
        {tarefasDoCartao(dados).map((tarefa) => {
          const registro = doRegistro(tarefa.id);
          const aoDecidir = tarefa.id === "roteador" && roteadorSobDemanda(dados)
            ? ROTEADOR_SOB_DEMANDA : registro?.aoDecidir;
          const avisa = avisaAEquipe(tarefa.id);
          const climaSozinho = estado === "sozinho" && tarefa.id === TAREFA_DO_CLIMA.id;
          const climaSemIa = tarefa.id === TAREFA_DO_CLIMA.id && !dados.tem_ia_de_sempre;
          return (
          <li
            key={tarefa.id}
            className="space-y-2 p-3"
            data-testid={`jev-tarefa-${tarefa.id}`}
            data-estado={tarefa.estado}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{t(tarefa.rotulo)}</span>
              {rodando && (
                <Badge
                  variant={
                    climaSozinho ? "warning" : roda(tarefa) && tarefa.estado === "decidindo" ? "success" : "neutral"
                  }
                >
                  {/* "Pausada", o verbo do botão: "Desligada" ao lado de "Pausar
                      esta tarefa" e do "Desligar" do Jev inteiro confundia os dois. */}
                  {tarefa.estado === "desligada"
                    ? t("Paused")
                    : parada(tarefa)
                      ? t("Doesn't run")
                      : climaSozinho
                        ? t("Decides on its own")
                        : tarefa.estado === "observando"
                          ? t("Only observes")
                          : avisa
                            ? t("Notifies the team")
                            : t("Decides")}
                </Badge>
              )}
              {/* "Nova": a tarefa é feminina. A chave "Novo" é a do agente novo. */}
              {tarefa.novo && <Badge variant="info">{t("New")}</Badge>}
            </div>

            {/* O selo sozinho não explicava nada e nunca sumia: diz o que ele
                quer dizer, e "Manter só observando" (abaixo) o tira. Parada, ela
                não observa nada — a linha do "Não roda" diz por quê. */}
            {rodando && tarefa.novo && tarefa.estado === "observando" && !parada(tarefa) && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-nova-${tarefa.id}`}>
                {avisa
                  ? t("Started on its own, only observing: nothing changes until you ask Jev to notify the team.")
                  : podeDecidir(tarefa.id)
                    ? t("Started on its own, only observing: nothing changes for the client until you let Jev decide.")
                    : t("Started on its own, only observing: nothing changes for the client.")}
              </p>
            )}

            {/* Sem esta linha, a tarefa ficava "Só observa" esperando uma
                comparação que nunca vem: o turno só pergunta ao Jev onde a IA
                de sempre também pergunta. Hoje só a manipulação acompanha camada.
                O nome é o que a tela do agente mostra — "Segurança" é só o nosso. */}
            {rodando && tarefa.estado !== "desligada" && tarefa.sem_camada && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-camada-${tarefa.id}`}>
                {t(
                  "Doesn't run right now: the “Detect attempt to manipulate the assistant” check is off. It applies to the whole company: turn it on by opening any agent, in the “Checks before sending” tab, under “Before the assistant reads.” Jev only asks where your regular AI also asks.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/agents">
                  {t("Open the agents")}
                </Link>
              </p>
            )}
            {rodando && tarefa.estado !== "desligada" && tarefa.sem_roteador && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-roteador-${tarefa.id}`}>
                {t(
                  "Doesn't run right now: no active intent router has intents for Jev to choose from. Jev only chooses the agent where a router already chooses — activate one, with its intents, in Routers.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/routers">
                  {t("Open the routers")}
                </Link>
              </p>
            )}
            {rodando && tarefa.estado !== "desligada" && tarefa.sem_fluxo === true && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-fluxo-${tarefa.id}`}>
                {t(
                  "Doesn't run right now: no published follow-up has the “Classify (AI)” step with two or more outputs. Jev only reads the client's reply where your usual AI chooses between outputs — publish a flow with that step in Follow-ups.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/followups">
                  {t("Open follow-ups")}
                </Link>
              </p>
            )}
            {/* As de pedido só são perguntadas onde o atendimento automático
                responderia: sem ele em número nenhum, "Só observa" com "nenhuma
                mensagem" seria para sempre. */}
            {rodando && tarefa.estado !== "desligada" && tarefa.sem_atendente === "ninguem_no_ar" && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-atendente-${tarefa.id}`}>
                {t(
                  "Doesn't run right now: no automated agent is live — Jev is only asked where an agent would reply. Publish an agent on a number, or take an agent off pause, in Agents.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/agents">
                  {t("Open the agents")}
                </Link>
              </p>
            )}
            {rodando && tarefa.estado !== "desligada" && tarefa.sem_atendente === "externo" && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-atendente-${tarefa.id}`}>
                {t(
                  "Doesn't run right now: this company's conversations are run by an outside system. Jev is only asked where an automated agent from here would reply.",
                )}
              </p>
            )}

            {/* Sem o botão, o porquê: a tarefa que só observa nesta versão. */}
            {rodando && roda(tarefa) && registro?.soObserva !== undefined && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-so-observa-${tarefa.id}`}>
                {t(registro.soObserva)}
              </p>
            )}

            {rodando && roda(tarefa) && tarefa.estado === "decidindo" && aoDecidir !== undefined && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-decide-${tarefa.id}`}>
                {t(aoDecidir)}
              </p>
            )}

            {/* A concordância de cada tarefa com a IA de sempre — o que se lê antes
                de deixar o Jev decidir. O clima conta "chamariam uma pessoa"; as
                outras, o mesmo rótulo (em `jev_observacoes`). A em cascata não
                concorda com nada — a regra de hoje sempre disse não onde ele foi
                perguntado —, e conta as mensagens em que ele percebeu o pedido. */}
            {rodando && roda(tarefa) && registro?.familia === "cascata" && tarefa.percebidos && (
              <PercebidosDaTarefa
                tarefa={tarefa}
                p={tarefa.percebidos}
                frase={registro.percebidos}
                formatar={(n) => inteiro.format(n)}
              />
            )}
            {rodando && roda(tarefa) && tarefa.estado === "observando" && !climaSozinho && registro?.familia !== "cascata" && concordanciaDa(tarefa, dados) !== null && (
              <ConcordanciaDaTarefa
                tarefa={tarefa}
                o={concordanciaDa(tarefa, dados)!}
                frase={registro?.concordancia ?? TAREFA_DO_CLIMA.concordancia}
                formatar={(n) => inteiro.format(n)}
              />
            )}

            {dados.pode_editar && rodando && (
              <div className="flex flex-wrap items-center gap-3">
                {/* Parada pela camada ou sem roteador, não há o que comparar antes
                    de decidir; e o clima sem a IA de sempre já decide sozinho. */}
                {tarefa.estado === "observando" && !parada(tarefa) && !climaSozinho && podeDecidir(tarefa.id) && (
                  <Button
                    size="sm"
                    disabled={enviando}
                    onClick={() => setAConfirmar({ tarefa, aberto: true })}
                  >
                    {avisa ? t("Notify the team") : t("Let Jev decide")}
                  </Button>
                )}
                {/* Sem este caminho, quem deixou o Jev decidir só voltaria a
                    comparar desligando — e religar mantém o estado gravado. */}
                {tarefa.estado === "decidindo" && !climaSozinho && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={enviando}
                    onClick={() =>
                      void mudar(corpoDaMudanca(tarefa, "observando"), t("Jev went back to only observing."))
                    }
                  >
                    {t("Go back to only observing")}
                  </Button>
                )}
                {/* Grava o estado que já vale: o selo "Nova" sai, e nada muda.
                    Parada, ela não observa nada — o botão prometeria o contrário. */}
                {tarefa.novo && tarefa.estado === "observando" && !parada(tarefa) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={enviando}
                    onClick={() =>
                      void mudar(
                        { tarefa: tarefa.id, estado: "observando" },
                        t("The task continues only observing."),
                      )
                    }
                  >
                    {t("Keep only observing")}
                  </Button>
                )}
                {/* Uma tarefa só, sem desligar o Jev: a tarefa nova começa
                    observando sozinha (R7), e quem não a quer precisa de uma
                    saída que não leve as outras junto. */}
                {tarefa.estado !== "desligada" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={enviando}
                    onClick={() => void mudar(corpoDaMudanca(tarefa, "desligada"), t("The task was paused."))}
                  >
                    {t("Pause this task")}
                  </Button>
                )}
                {/* Pausada, a tarefa volta observando — nunca direto a decidir.
                    A exceção é o clima sem a IA de sempre: não há com quem
                    comparar, e o worker o deixa decidir sozinho (DEC-012 #5). O
                    aviso vem ANTES do clique. */}
                {tarefa.estado === "desligada" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={enviando}
                    onClick={() => void mudar(corpoDaMudanca(tarefa, "observando"), t("The task was turned back on."))}
                  >
                    {t("Turn back on")}
                  </Button>
                )}
              </div>
            )}
            {tarefa.id === "roteador" && tarefa.estado === "decidindo" && rodando && (
              <div className="mt-2 space-y-1 text-xs" data-testid="jev-modo-roteador">
                <label htmlFor="jev-router-mode" className="block font-medium">{t("How the router queries the AIs")}</label>
                <select id="jev-router-mode" className="block rounded-md border bg-background p-2 text-sm"
                  value={roteadorSobDemanda(dados) ? "sob_demanda" : "comparacao"} disabled={!dados.pode_editar || enviando}
                  onChange={(e) => void mudar({ modo_roteador: e.target.value }, t("Router mode saved."))}>
                  <option value="comparacao">{t("Compare Jev and the usual AI")}</option>
                  <option value="sob_demanda" disabled={dados.roteador_tem_ia_de_sempre !== true}>{t("Jev; usual AI only as fallback")}</option>
                </select>
                {dados.roteador_tem_ia_de_sempre !== true ? (
                  <p className="text-muted-foreground" data-testid="jev-modo-roteador-sem-ia">{t(ROTEADOR_SOB_DEMANDA_SEM_IA)}</p>
                ) : (
                  <p className="text-muted-foreground">{roteadorSobDemanda(dados)
                    ? t("The usual AI is only called if Jev fails or is unsure.")
                    : t("Both AIs respond; Jev's choice decides.")}</p>
                )}
                <Link href="/app/ai/runs?tab=roteamento" className="underline underline-offset-4">{t("View routing results")}</Link>
              </div>
            )}
            {dados.pode_editar && rodando && tarefa.estado === "desligada" && climaSemIa && (
              <p className="text-xs text-muted-foreground" data-testid="jev-religar-clima-sozinho">
                {t(
                  "Without a main AI, the reactivated mood check goes back to deciding on its own: there's no one to compare with and no one to cover for a Jev failure.",
                )}
              </p>
            )}
          </li>
          );
        })}
      </ul>

      <div>
        <p className="text-xs text-muted-foreground">
          {t("In the last")} {n.dias} {t("days")}
        </p>
        {/* As colunas seguem a largura do CARTÃO, não a da tela: com a barra
            lateral aberta, um tablet de 800 px dava 3 colunas de 117 px e
            partia "US$ 0,000049" (130 px) em duas linhas. 9rem cabe o número
            mais largo; abaixo disso a coluna desce para a linha seguinte. */}
        <dl
          className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6 gap-y-3 border-t border-border pt-3"
          data-testid="jev-numeros"
        >
          {/* Respostas, e não mensagens: com mais de uma tarefa, cada mensagem
              do cliente rende uma resposta por tarefa. */}
          <Numero rotulo={t("Jev’s responses")} valor={inteiro.format(n.decisoes)} />
          <Numero rotulo={t("Upset clients detected")} valor={inteiro.format(n.irritados)} />
          <Numero
            rotulo={t("Cost")}
            valor={n.custo_cents === null ? "—" : usd.format(n.custo_cents / 100)}
          />
          <Numero
            rotulo={t("Average time")}
            valor={n.latencia_media_ms === null ? "—" : `${segundos.format(n.latencia_media_ms / 1000)} s`}
          />
          {/* Sem IA de sempre para o clima não há quem o cubra: um zero que nunca
              muda só confunde. Mas o roteador tem a IA dele, e a cobertura dele
              conta aqui também. */}
          {(dados.tem_ia_de_sempre || n.reservas > 0) && (
            <Numero rotulo={t("Times your usual AI covered for Jev")} valor={inteiro.format(n.reservas)} />
          )}
        </dl>
        {n.custo_incompleto && (
          <p className="mt-2 text-xs text-muted-foreground" data-testid="jev-custo-parcial">
            {t(
              "Part of the measurements came from a version of Jev with no known price: the cost shown only adds up the others.",
            )}
          </p>
        )}
      </div>

      {falha && (
        <p className="rounded-md bg-warning-bg p-2 text-xs text-warning-fg" data-testid="jev-ultima-falha">
          <span className="font-medium">
            {t("Last failure")}
            {falha.tarefa ? <> — {t(falha.tarefa)}</> : null} ({new Date(falha.em).toLocaleString(tagDoIdioma)}):
          </span>{" "}
          {oQueFazer ? t(oQueFazer) : t("Jev couldn’t measure.")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* `py-1`: 28 px de alvo de toque (tinha 20), sem deixar de parecer link. */}
        <Link
          className="inline-block py-1 text-sm underline underline-offset-4"
          href={`/app/ai/runs?provider=${PROVEDOR_DO_JEV}`}
        >
          {t("See Jev’s decisions")}
        </Link>
        {dados.pode_editar && (
          <Button
            size="sm"
            variant="ghost"
            disabled={enviando}
            onClick={() => void mudar({ ligado: false }, t("Jev was turned off."))}
          >
            {t("Turn off")}
          </Button>
        )}
      </div>

      <ConfirmarDecidir
        modoRoteador={roteadorSobDemanda(dados) ? "sob_demanda" : "comparacao"}
        pedido={aConfirmar}
        aoFechar={() => setAConfirmar((p) => p && { ...p, aberto: false })}
        aoConfirmar={(tarefa) =>
          void mudar(
            corpoDaMudanca(tarefa, "decidindo"),
            avisaAEquipe(tarefa.id) ? t("Jev now notifies the team.") : t("Now Jev decides."),
          )
        }
      />
    </div>
  );
}

/**
 * "Deixar o Jev decidir" muda o atendimento de toda mensagem seguinte: antes de
 * o clique valer, o efeito daquela tarefa (do registro, `aoConfirmarDecidir`) e
 * o caminho de volta.
 */
function ConfirmarDecidir({
  modoRoteador,
  pedido,
  aoFechar,
  aoConfirmar,
}: {
  modoRoteador?: "comparacao" | "sob_demanda";
  pedido: { tarefa: TarefaNoCartao; aberto: boolean } | null;
  aoFechar: () => void;
  aoConfirmar: (tarefa: TarefaNoCartao) => void;
}) {
  const t = useT();
  const tarefa = pedido?.tarefa ?? null;
  const efeito = tarefa?.id === "roteador" && modoRoteador === "sob_demanda"
    ? ROTEADOR_SOB_DEMANDA : tarefa ? doRegistro(tarefa.id)?.aoConfirmarDecidir : undefined;
  const avisa = tarefa !== null && avisaAEquipe(tarefa.id);
  return (
    <AlertDialog open={pedido?.aberto === true} onOpenChange={(aberto) => !aberto && aoFechar()}>
      <AlertDialogContent data-testid="jev-confirmar-decidir" data-tarefa={tarefa?.id}>
        <AlertDialogHeader>
          <AlertDialogTitle>{avisa ? t("Notify the team?") : t("Let Jev decide?")}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              {tarefa && <p className="font-medium text-foreground">{t(tarefa.rotulo)}</p>}
              {efeito !== undefined && <p>{t(efeito)}</p>}
              <p>{t("You can go back to only observing whenever you want.")}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => tarefa && aoConfirmar(tarefa)}>
            {avisa ? t("Notify the team") : t("Let Jev decide")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ConcordanciaDaTarefa({
  tarefa,
  o,
  frase,
  formatar,
}: {
  tarefa: TarefaNoCartao;
  o: Concordancia;
  /** EM QUE os dois concordaram — a régua da tarefa, do registro. */
  frase: { antes: string; depois: string };
  formatar: (n: number) => string;
}) {
  const t = useT();
  const doClima = tarefa.id === TAREFA_DO_CLIMA.id;
  // O testid do clima é o da onda 1: as specs o leem.
  return (
    <p className="text-sm" data-testid={doClima ? "jev-concordancia" : `jev-concordancia-${tarefa.id}`}>
      {o.comparadas === 0 ? (
        t("There are no messages measured by both yet. The comparison will appear here as soon as there are.")
      ) : (
        <>
          {t("In the last")} {o.dias} {t(frase.antes)}{" "}
          {/* A fonte do texto, com algarismos de largura igual: a mono, no meio
              da frase, abria "5  de  7" com espaços largos. */}
          <span className="font-medium tabular-nums" data-testid={`jev-concordancia-numeros-${tarefa.id}`}>
            {formatar(o.concordaram)} {t("of")} {formatar(o.comparadas)}
          </span>{" "}
          {t(frase.depois)}
          {o.teto_da_amostra !== undefined && (
            <>
              {" "}
              {t("The calculation uses only the")} {formatar(o.teto_da_amostra)} {t("most recent messages of the period.")}
            </>
          )}
          {/* O que decidir muda na manipulação: o alerta forte que só ele daria. */}
          {o.so_o_jev_alto !== undefined && (
            <>
              {" "}
              {t("Only Jev would give the strong alert in")}{" "}
              <span className="font-medium tabular-nums">{formatar(o.so_o_jev_alto)}</span>{" "}
              {t("of them — that’s what changes if you let Jev decide.")}
            </>
          )}
        </>
      )}
    </p>
  );
}

/**
 * "Nos últimos 30 dias, o Jev percebeu N mensagens pedindo … em que a regra de
 * hoje não reconheceu o pedido." — e, quando há, as conversas das mais
 * recentes, para quem quer ver o que o cliente disse. Cada link diz de quando é
 * a mensagem: cinco "Abrir conversa" iguais não diriam qual é qual.
 *
 * A frase é traduzida INTEIRA (a do registro, para nenhuma, uma ou várias) e só
 * então recebe os números: o `{n}` em destaque é onde a tradução o pôs. O zero
 * tem frase própria, sem número: "percebeu 0 mensagens" lia-se como defeito.
 */
function PercebidosDaTarefa({
  tarefa,
  p,
  frase,
  formatar,
}: {
  tarefa: TarefaNoCartao;
  p: NonNullable<TarefaNoCartao["percebidos"]>;
  /** A frase do registro, com `{dias}` e `{n}` (a de nenhuma, só `{dias}`). */
  frase: { nenhuma: string; uma: string; varias: string };
  formatar: (n: number) => string;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const quando = new Intl.DateTimeFormat(tagDoIdioma, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const escolhida = p.mensagens === 0 ? frase.nenhuma : p.mensagens === 1 ? frase.uma : frase.varias;
  const [antes = "", depois] = t(escolhida).replace("{dias}", formatar(p.dias)).split("{n}");
  return (
    <div className="space-y-1 text-sm">
      <p data-testid={`jev-percebidos-${tarefa.id}`}>
        {antes}
        {depois !== undefined && (
          <>
            <span className="font-medium tabular-nums">{formatar(p.mensagens)}</span>
            {depois}
          </>
        )}
      </p>
      {p.mensagens > 0 && p.conversas.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid={`jev-percebidos-conversas-${tarefa.id}`}>
          <span className="text-muted-foreground">{t("See the conversations:")}</span>
          {p.conversas.map((c) => {
            const em = quando.format(new Date(c.em));
            return (
              <Link
                key={c.href}
                className="inline-block py-1 underline underline-offset-4"
                href={c.href}
                aria-label={`${t("Open the conversation for the request from")} ${em}`}
              >
                {em}
              </Link>
            );
          })}
        </p>
      )}
    </div>
  );
}

function Numero({ rotulo, valor }: { rotulo: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5 font-mono text-lg break-words">{valor}</dd>
    </div>
  );
}
