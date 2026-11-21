"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { EntradaDaAgenda } from "@/components/agenda/EntradaDaAgenda";
import { EnderecoDaMarcacao } from "@/components/agenda/EnderecoDaMarcacao";
import { VinculoDaMarcacao } from "@/components/agenda/VinculoDaMarcacao";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import { useT } from "@/hooks/i18n/useT";

import { addDays, format, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import * as React from "react";

import { AvisoDaConexaoGoogle } from "./_components/AvisoDaConexaoGoogle";
import { CamadaDatasDosNegocios } from "./_components/CamadaDatasDosNegocios";
import { CartaoDaConexaoGoogle } from "./_components/CartaoDaConexaoGoogle";

import { AgendaInterativa } from "@/components/agenda/AgendaInterativa";
import { PainelDoDia } from "@/components/agenda/PainelDoDia";
import { ReservasColetivas } from "@/components/agenda/ReservasColetivas";
import { FiltroDePessoas } from "@/components/agenda/FiltroDePessoas";
import { HistoricoDaAgenda } from "@/components/agenda/HistoricoDaAgenda";
import type { Agendamento, HorarioLivre, VisaoDaAgenda } from "@/components/agenda/tipos";
import { EmptyAgenda } from "@/components/empty";
import { rotuloDoLocal } from "@/lib/agenda/locais";
import {
  MAXIMO_DE_CONVIDADOS_DA_EQUIPE,
  equipeParaSalvar,
  estaNaAgendaDe,
} from "@/lib/agenda/convidados-da-equipe";
import { duracaoEscolhidaValida } from "@/lib/agenda/duracao-escolhida";
import { ancoraAoFecharPainel } from "@/lib/agenda/ancora-depois-de-marcar";
import { ancoraLocalDoDia } from "@/lib/agenda/semana-semente";
import { dataDeParede, diaLocalISO, partesNoFuso } from "@/lib/agenda/fuso";
import { janelaDoMesVisivel } from "@/lib/agenda/janela-do-mes-visivel";
import type { EscolhaDaCamada } from "@/lib/agenda/preferencia-da-camada";
import { definirCamadaDatasDosNegocios } from "@/app/actions/settings/definirCamadaDatasDosNegocios";
import { quadroDisponivel } from "@/lib/agenda/quadro-por-profissional";
import { diasDoRecorte, recorteDaGrade as recorteDaGradeDe } from "@/lib/agenda/recorte-da-grade";
import { resolverResponsavelDoPainel } from "@/lib/agenda/responsavel-do-painel";
import { useVinculoDaMarcacao } from "@/lib/agenda/vinculo-da-marcacao";
import { Button } from "@/components/ui/button";
import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAgendamentos } from "@/hooks/agenda/useAgendamentos";
import { useFechamentosDaGrade } from "@/hooks/agenda/useFechamentosDaGrade";
import { useHorariosLivres } from "@/hooks/agenda/useHorariosLivres";
import { useMarcarAgendamento } from "@/hooks/agenda/useMarcarAgendamento";
import {
  useCancelarAgendamento,
  useRegistrarDesfecho,
  useRemarcarAgendamento,
} from "@/hooks/agenda/useRemarcarAgendamento";
import { usePessoasDaAgenda } from "@/hooks/agenda/usePessoasDaAgenda";
import { CalendarPlus, CaretLeft, CaretRight } from "@/lib/ui/icons";
import type { FunilComDatas } from "@/lib/agenda/datas-dos-negocios";
import { cn } from "@/lib/utils";

const VISOES: Array<{ id: VisaoDaAgenda; rotulo: string }> = [
  { id: "dia", rotulo: "Day" },
  { id: "semana", rotulo: "Week" },
  { id: "mes", rotulo: "Month" },
  // UMA LINHA POR PROFISSIONAL, o dia na horizontal (#4186). É uma visão da
  // MESMA agenda, não uma tela à parte:
  { id: "quadro", rotulo: "Board" },
];

/** A tela da Agenda. */
export function AgendaClient({
  tituloDaAgenda,
  fusoDaAgenda,
  fusoDeApresentacao,
  hojeNaOrganizacao,
  usuarioId,
  googleConfigurado,
  contaConectada,
  enderecoDeRetorno,
  faltaNoGoogle,
  linkDeConfiguracaoDoGoogle,
  tiposIniciais,
  agendamentosIniciais,
  podeMarcar,
  funisComDatas,
  escolhaDaCamada,
}: {
  tituloDaAgenda?: string | null;
  /**
   * O fuso RESOLVIDO da organização (`fusoUtilizavel(activeOrg.timezone)`,
   * calculado em `page.tsx`). É a régua da grade:
   */
  fusoDaAgenda: string;
  fusoDeApresentacao: string | null;
  /**
   * A data de HOJE no fuso da ORGANIZAÇÃO, resolvida pelo servidor
   * (`yyyy-MM-dd`). É a mesma que gerou a semente de compromissos.
   */
  hojeNaOrganizacao: string;
  /** Id de quem está logado — a única fonte para o rótulo "Você". */
  usuarioId: string;
  googleConfigurado: boolean;
  contaConectada?: string | null;
  enderecoDeRetorno?: string;
  faltaNoGoogle: string[];
  /** Preenchido só para quem administra a instalação — ver `page.tsx`. */
  linkDeConfiguracaoDoGoogle?: string;
  /** Tipos ativos, resolvidos no servidor: não há rota que os liste ainda. */
  tiposIniciais: Array<{
    id: string;
    nome: string;
    duracaoMin: number;
    donoId: string | null;
    servicoColetivo?: boolean;
    /** Qualquer serviço (`service_enabled`), individual ou coletivo. */
    servico?: boolean;
    localKind: string | null;
    localDetalhes: string | null;
  }>;
  /** A semana corrente, resolvida no servidor: `GET /agendamentos` não existe. */
  agendamentosIniciais: Agendamento[];
  /**
   * Quem está logado pode MARCAR — o mesmo piso da rota (`requireRole("agent")`
   * em `app/api/v1/agenda/agendamentos/route.ts`).
   */
  podeMarcar: boolean;
  /**
   * Os funis que declaram campo de data do negócio — a matéria-prima da camada
   * "Datas dos negócios" (#3221), resolvida no servidor.
   */
  funisComDatas?: FunilComDatas[];
  /** A escolha da camada "Datas dos negócios" que a pessoa deixou (#4436). */
  escolhaDaCamada?: EscolhaDaCamada;
}) {
  const localeDaData = useLocaleDeData();
  const t = useT();
  const router = useRouter();
  const [marcando, setMarcando] = React.useState(false);
  // O compromisso criado NESTA abertura do painel. Serve para levar a grade até
  // ele quando o painel fechar por qualquer caminho — ver `ancoraAoFecharPainel`.
  const [marcadoEm, setMarcadoEm] = React.useState<string | null>(null);
  // QUEM SERÁ ATENDIDO. A regra inteira — e por que ela não é "limpar ao
  // fechar" — está em `lib/agenda/vinculo-da-marcacao.ts`. Em uma frase:
  const {
    vinculo,
    registrarRota: registrarVinculoDaRota,
    reiniciar: reiniciarVinculo,
    escolher: escolherVinculo,
  } = useVinculoDaMarcacao();
  const contactId = vinculo.contact;
  const conversationId = vinculo.conversation;
  const onContext = React.useCallback(
    (contact: string, conversation: string) => {
      // Só abre sozinho quando a rota TROUXE um cliente: a chamada sem cliente
      // é a que avisa que a página deixou de ter contexto, e ela não é um …
      const trouxeCliente = registrarVinculoDaRota({ contact, conversation });
      // TERCEIRA PORTA da mesma escrita: o "Marcar compromisso" do Inbox chega
      // por aqui e abriria o painel.
      if (podeMarcar && trouxeCliente) setMarcando(true);
    },
    [podeMarcar, registrarVinculoDaRota],
  );
  /** OS CONVIDADOS DA EQUIPE (#4006). */
  const [convidadosDaEquipe, setConvidadosDaEquipe] = React.useState<string[]>([]);
  /** A EQUIPE QUE O COMPROMISSO JÁ TINHA quando o painel abriu (#4006). */
  const [equipeAoAbrir, setEquipeAoAbrir] = React.useState<string[]>([]);
  /** Abrir o painel do zero: o vínculo volta a ser o da rota, nunca o da vez anterior. */
  const abrirMarcacao = React.useCallback(() => {
    reiniciarVinculo();
    // A equipe também volta ao zero: sem isto, os convidados de um compromisso
    // remarcado antes continuariam marcados numa marcação NOVA — e seriam …
    setConvidadosDaEquipe([]);
    setEquipeAoAbrir([]);
    setMarcando(true);
  }, [reiniciarVinculo]);
  /** GRAVAR A ESCOLHA DA CAMADA "DATAS DOS NEGÓCIOS" (#4436). */
  const gravarEscolhaDaCamada = React.useCallback((escolha: EscolhaDaCamada) => {
    void definirCamadaDatasDosNegocios(escolha);
  }, []);
  // O horário que veio de um CLIQUE NA GRADE. Preenchido, o painel abre já em
  // "confirmando" naquele instante; vazio, ele abre pedindo o dia, como sempre.
  const [horarioEscolhido, setHorarioEscolhido] = React.useState<HorarioLivre | null>(null);
  // REMARCAR reusa o painel de marcação: escolher horário novo é o MESMO gesto
  // de escolher o primeiro, e uma segunda tela para a mesma pergunta seria duas …
  const [remarcandoId, setRemarcandoId] = React.useState<string | null>(null);
  // O TIPO DO COMPROMISSO REMARCADO (prova de tela do #4507). Remarcar é sobre
  // AQUELE compromisso:
  const [tipoDaRemarcacaoId, setTipoDaRemarcacaoId] = React.useState<string | null>(null);
  // CANCELAR pede motivo, e o motivo é obrigatório na rota. Não é burocracia: é
  // o que a equipe lê ao ver o horário vago.
  const [cancelandoId, setCancelandoId] = React.useState<string | null>(null);
  const [motivo, setMotivo] = React.useState("");
  // O CONVIDADO, opcional. O e-mail da ficha do cliente já vai no convite
  // do Google quando existe.
  const [emailConvidado, setEmailConvidado] = React.useState("");
  const alternarConvidadoDaEquipe = (id: string) =>
    setConvidadosDaEquipe((antes) =>
      antes.includes(id) ? antes.filter((x) => x !== id) : [...antes, id],
    );
  const emailConvidadoLimpo = emailConvidado.trim();
  // A MESMA pergunta que a rota faz, feita aqui só para não gastar um 422 com
  // uma letra faltando no domínio.
  const emailConvidadoInvalido =
    emailConvidadoLimpo.length > 0 && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailConvidadoLimpo);
  // `null` = ainda não mexeu: o campo mostra o local do TIPO. String (mesmo
  // vazia) = a pessoa editou, e o tipo novo não pode devolver o que ela apagou.
  const [enderecoEditado, setEnderecoEditado] = React.useState<string | null>(null);
  const [observacao, setObservacao] = React.useState("");
  /**
   * O TÍTULO LIVRE DO COMPROMISSO (#3766) — a agenda também serve para
   * atendimento externo, e "OS 1234" ou "Atendimento fulano" é o que quem olha …
   */
  const [tituloLivre, setTituloLivre] = React.useState("");
  const marcar = useMarcarAgendamento();
  const remarcar = useRemarcarAgendamento();
  const cancelar = useCancelarAgendamento();
  const desfecho = useRegistrarDesfecho();
  // ⚠️ ERA `tiposIniciais[0] ?? null` — uma constante, sem seletor em lugar
  // nenhum.
  const busca = useSearchParams();
  const caminho = usePathname();
  const [tipoId, setTipoId] = React.useState<string | null>(
    () => busca.get("tipo") ?? tiposIniciais[0]?.id ?? null,
  );
  const tipoSelecionado = tiposIniciais.find((t) => t.id === tipoId) ?? tiposIniciais[0] ?? null;
  // ponytail: tipo inativo (fora de `tiposIniciais`) cai no selecionado, como antes.
  const tipo =
    (remarcandoId ? tiposIniciais.find((t) => t.id === tipoDaRemarcacaoId) : undefined) ??
    tipoSelecionado;
  /** ESCOLHER O TIPO GRAVA NA URL — a outra metade do `useState` acima. */
  const escolherTipo = React.useCallback(
    (id: string) => {
      setTipoId(id);
      const parametros = new URLSearchParams(busca.toString());
      if (id) parametros.set("tipo", id);
      else parametros.delete("tipo");
      const query = parametros.toString();
      window.history.replaceState(null, "", query ? `${caminho}?${query}` : caminho);
    },
    [busca, caminho],
  );
  const endereco = enderecoEditado ?? tipo?.localDetalhes ?? "";
  const [visaoEscolhida, setVisao] = React.useState<VisaoDaAgenda>("semana");
  /** No CELULAR a agenda abre no DIA, não na semana. */
  React.useEffect(() => {
    // O aviso da regra é justo em geral; aqui trocar a visão É o ponto do efeito.
    // A largura só existe no cliente, e decidir antes divergiria da hidratação.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (window.matchMedia("(max-width: 767px)").matches) setVisao("dia");
  }, []);
  const [isolada, setIsolada] = React.useState<string | null>(null);
  /** QUEM ATENDE a marcação aberta por um clique no QUADRO (#4186). */
  const [profissionalDoClique, setProfissionalDoClique] = React.useState<string | null>(null);
  const donoDaMarcacao = profissionalDoClique ?? isolada;
  // Fechou o painel, o profissional do clique morre junto: a próxima marcação
  // (pelo botão, pela grade, pela conversa) volta a seguir o filtro.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- zerar ao fechar É o ponto: o painel fecha por vários caminhos e todos precisam esquecer a linha clicada.
    if (!marcando) setProfissionalDoClique(null);
  }, [marcando]);
  /** A ÂNCORA NASCE DO RELÓGIO DA ORGANIZAÇÃO, não do navegador. */
  const [ancora, setAncora] = React.useState(() => ancoraLocalDoDia(hojeNaOrganizacao));

  // AS PESSOAS SÃO REAIS, e vêm da lista MÍNIMA da agenda — `/api/v1/agenda/pessoas`
  // (`ROTA_DA_LISTA_DE_PESSOAS`, `lib/agenda/lista-de-pessoas.ts`), papel mínimo …
  const { data: pessoas = [] } = usePessoasDaAgenda();

  // O QUADRO SÓ APARECE COM DOIS OU MAIS PROFISSIONAIS COM AGENDA (doc 307). A
  // conta sai da MESMA lista do filtro de pessoas.
  const temQuadro = quadroDisponivel(pessoas.length);
  const visao: VisaoDaAgenda =
    visaoEscolhida === "quadro" && !temQuadro ? "semana" : visaoEscolhida;

  // A JANELA ACOMPANHA O MÊS QUE O PAINEL MOSTRA.
  /** A DURAÇÃO ESCOLHIDA NA MARCAÇÃO (issue #3709) — `null` = a do serviço. */
  const [duracaoEscolhida, setDuracaoEscolhida] = React.useState<number | null>(null);
  // Trocar o serviço volta ao padrão DELE: a duração escolhida era do outro, e
  // não deve nem por um render viajar na consulta do serviço novo.
  React.useEffect(() => {
    setDuracaoEscolhida(null);
  }, [tipoId]);
  // Mesmo relógio da grade: o mini-calendário abre no mês da ORGANIZAÇÃO.
  const [mesDoPainel, setMesDoPainel] = React.useState(() =>
    startOfMonth(ancoraLocalDoDia(hojeNaOrganizacao)),
  );
  const onMesVisivel = React.useCallback((mes: Date) => {
    const proximo = startOfMonth(mes);
    setMesDoPainel((atual) => (atual.getTime() === proximo.getTime() ? atual : proximo));
  }, []);
  // Reabrir o painel ou trocar o tipo pede `agora` novo. O relógio não entra
  // na chave do React Query por milissegundo — só quando estes mudam.
  const agoraDaAbertura = React.useMemo(
    () => new Date(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `new Date()` é o ponto: o valor só pode mudar quando a abertura ou o tipo mudam.
    [marcando, tipo?.id],
  );
  const janelaDeBusca = React.useMemo(() => {
    const { de, ate } = janelaDoMesVisivel(mesDoPainel, agoraDaAbertura);
    return { de: de.toISOString(), ate: ate.toISOString() };
  }, [mesDoPainel, agoraDaAbertura]);

  // A consulta de horários mora MAIS ABAIXO (#3709): ela precisa da duração do
  // compromisso que está sendo remarcado, que só existe depois da lista de …


  // OS AGENDAMENTOS SÃO REAIS, e agora TAMBÉM se atualizam sem recarregar.
  const recorteDaGrade = React.useMemo(() => {
    const { de, ate } = recorteDaGradeDe(visao, ancora);
    return { de: de.toISOString(), ate: ate.toISOString() };
  }, [visao, ancora]);

  // A JANELA DA CAMADA "Datas dos negócios" (#3221): os dias que a grade
  // desenha, na mesma leitura das colunas dela.
  const janelaDaCamada = React.useMemo(() => diasDoRecorte(visao, ancora), [visao, ancora]);

  // A janela que o SERVIDOR pintou. Sem esta comparação, navegar para outra
  // semana mostraria os compromissos DESTA por um instante — o fallback estaria …
  const [recorteDoServidor] = React.useState(() => recorteDaGrade);
  const naJanelaDoServidor =
    recorteDaGrade.de === recorteDoServidor.de && recorteDaGrade.ate === recorteDoServidor.ate;

  const { data: agendamentosVivos } = useAgendamentos(recorteDaGrade);
  const todos: Agendamento[] =
    agendamentosVivos ?? (naJanelaDoServidor ? agendamentosIniciais : []);

  const agendamentos = React.useMemo(
    () => (isolada === null ? todos : todos.filter((a) => estaNaAgendaDe(a, isolada))),
    [isolada, todos],
  );

  /** A DURAÇÃO DO COMPROMISSO QUE ESTÁ SENDO REMARCADO (#3709). */
  const duracaoDoCompromisso = React.useMemo(() => {
    if (!remarcandoId) return null;
    const alvo = agendamentos.find((a) => a.id === remarcandoId);
    if (!alvo) return null;
    const minutos = Math.round(
      (new Date(alvo.termina).getTime() - new Date(alvo.comeca).getTime()) / 60_000,
    );
    return duracaoEscolhidaValida(minutos) ? minutos : null;
  }, [remarcandoId, agendamentos]);

  // Os horários vêm da rota real — a mesma que a IA usa, então tela e agente
  // oferecem exatamente os mesmos horários.
  const { data: horarios, isError: horariosFalharam } = useHorariosLivres(
    marcando && tipo
      ? {
          event_type_id: tipo.id,
          // O PROFISSIONAL ISOLADO MANDA NA CONSULTA (#4186). Sem isto, isolar a
          // Ana mostrava os blocos dela e oferecia os horários da jornada do dono …
          owner_user_id: donoDaMarcacao ?? undefined,
          de: janelaDeBusca.de,
          ate: janelaDeBusca.ate,
          // A DURAÇÃO ENTRA NA CONSULTA (#3709): quem decide o que está livre é
          // o motor, no servidor, e ele precisa saber quanto tempo cada slot …
          duracao_minutos: tipo.servico
            ? undefined
            : (duracaoEscolhida ?? duracaoDoCompromisso ?? tipo.duracaoMin),
        }
      : null,
  );

  const horariosPorDia = React.useMemo(() => {
    const mapa: Record<string, Array<{ instante: string; rotulo: string }>> = {};
    for (const s of horarios?.slots ?? []) {
      const d = new Date(s.inicio);
      // A CHAVE E O RÓTULO SAEM DO FUSO DA ORGANIZAÇÃO: o slot das 09:00 da
      // clínica é daquele dia e daquela hora PARA ELA, não para quem está …
      const chave = diaLocalISO(d, fusoDaAgenda);
      const p = partesNoFuso(d, fusoDaAgenda);
      const dois = (n: number) => String(n).padStart(2, "0");
      (mapa[chave] ??= []).push({
        instante: s.inicio,
        rotulo: `${dois(p.hora)}:${dois(p.minuto)}`,
      });
    }
    return mapa;
  }, [horarios, fusoDaAgenda]);

  // A GRADE não mostra cancelado — ele fica só na aba "Cancelados" do
  // histórico, que lê `agendamentos` (cheio) e o separa sozinha em `separar()`. …
  const agendamentosDaGrade = React.useMemo(
    () => agendamentos.filter((a) => a.situacao !== "cancelled"),
    [agendamentos],
  );

  // As faixas FECHADAS em "Dias fora da rotina" — e pela MESMA pessoa isolada que
  // os agendamentos:
  const { data: fechamentosVivos } = useFechamentosDaGrade(recorteDaGrade, fusoDaAgenda);
  const fechamentosDaGrade = React.useMemo(
    () =>
      (fechamentosVivos ?? []).filter((f) => isolada === null || f.responsavelId === isolada),
    [fechamentosVivos, isolada],
  );

  /** O que é ACIONÁVEL — o que a lista "Próximos" pode oferecer botão para fazer. */
  const agendamentosAcionaveis = React.useMemo(
    () => agendamentos.filter((a) => a.origem !== "google_sync"),
    [agendamentos],
  );

  const passo = visao === "mes" ? 30 : visao === "semana" ? 7 : 1;
  // O PADRÃO de formato também muda de idioma, não só o locale:
  const periodo =
    visao === "mes"
      ? format(ancora, t("MMMM yyyy"), { locale: localeDaData })
      : visao === "semana"
        ? `${format(startOfWeek(ancora, { weekStartsOn: 0 }), t("MMM d"), { locale: localeDaData })} — ${format(addDays(startOfWeek(ancora, { weekStartsOn: 0 }), 6), t("MMM d"), { locale: localeDaData })}`
        : format(ancora, t("EEEE, MMMM d"), { locale: localeDaData });

  return (
    <div
      data-testid="tela-agenda"
      data-fonte={agendamentosIniciais.length > 0 ? "api" : "api-sem-dado"}
      data-fuso={fusoDeApresentacao ?? "organizacao"}
      className="flex h-full flex-col gap-4 p-6"
    >
      {tiposIniciais.some((tipo) => tipo.servicoColetivo) && <ReservasColetivas today={hojeNaOrganizacao} zone={fusoDaAgenda} canWrite={podeMarcar}/>}
      {/*
        Em Suspense porque `useSearchParams` obriga: sem a fronteira, o Next
        reprova o build da rota. Fallback nulo porque a ausência do aviso é o
        estado normal — quem chega pela navegação não tem query nenhuma.
      */}
      <React.Suspense fallback={null}>
        <AvisoDaConexaoGoogle />
        <EntradaDaAgenda onContext={onContext} />
      </React.Suspense>

      <CartaoDaConexaoGoogle
        configurado={googleConfigurado}
        falta={faltaNoGoogle}
        linkDeConfiguracao={linkDeConfiguracaoDoGoogle}
        contaConectada={contaConectada}
        enderecoDeRetorno={enderecoDeRetorno}
      />

      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{tituloDaAgenda ?? t("Appointments")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("What's booked, with whom, and who's attending — yours and your team's.")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {/* "Hoje" é o hoje DA ORGANIZAÇÃO. Com `new Date()` o botão desfazia a
              âncora do servidor e devolvia a semana do navegador — o defeito que
              a tela acabou de fechar, a um clique de distância. */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAncora(ancoraLocalDoDia(hojeNaOrganizacao))}
          >
            {t("Today")}
          </Button>
          {/*
            DESABILITADO COM O MOTIVO À VISTA, e não ligado a um `onClick` vazio.
            Enquanto a frente 1 não expõe `/api/v1/agenda` não há o que marcar, e
            um botão primário, com cor de ação e sem `disabled`, que não faz nada
            ao clique é pior do que não existir: quem clica conclui que o produto
            está quebrado e não tem o que reportar além de "não abre". É o
            anti-pattern de controle decorativo, e esta base já pagou por ele.

            O motivo vai em texto ao lado, não só no `title`: atributo de
            hover não existe para quem usa toque, que é o dono de clínica no
            celular.
          */}
          {podeMarcar && !tipo && (
            // Sem NENHUM tipo de agendamento cadastrado não há o que marcar — e
            // isto é diferente de "a API não existe":
            <span
              data-testid="motivo-novo-agendamento"
              className="hidden text-xs text-text-subtle sm:inline"
            >
              {t("Register an appointment type to get started")}
            </span>
          )}
          {/* PRIMEIRA PORTA da escrita nesta tela. Quem só lê não vê o botão: o
              403 da rota nunca chega a ser oferecido, e o rótulo segue igual (a
              spec e2e o acha por papel/rótulo, e não muda). */}
          {podeMarcar && (
            <Button
              size="sm"
              disabled={!tipo}
              // `data-testid` porque o RÓTULO deixou de ser estável: até este PR
              // ele era literal, e `agenda-escopo-da-organizacao.spec.ts` o acha …
              data-testid="novo-agendamento"
              title={tipo ? undefined : t("Register an appointment type to get started")}
              onClick={abrirMarcacao}
            >
              <CalendarPlus size={16} weight="bold" aria-hidden />
              <span>{t("New appointment")}</span>
            </Button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Previous period")}
              data-testid="periodo-anterior"
              onClick={() => setAncora((d) => addDays(d, -passo))}
            >
              <CaretLeft size={16} weight="bold" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("Next period")}
              data-testid="periodo-seguinte"
              onClick={() => setAncora((d) => addDays(d, passo))}
            >
              <CaretRight size={16} weight="bold" aria-hidden />
            </Button>
          </div>
          {/*
            `first-letter:uppercase` e NÃO `capitalize`: o `capitalize` do CSS
            maiúscula toda palavra, e o date-fns em pt-br devolve "23 de ago" —
            virava "23 De Ago". Preposição com maiúscula é o detalhe que faz o
            produto parecer traduzido em vez de escrito, e fica na primeira
            linha abaixo do título.
          */}
          <span
            data-testid="periodo"
            /* QUEBRA EM DUAS LINHAS NO CELULAR, em vez de cortar. */
            className="text-sm font-semibold text-balance first-letter:uppercase lg:truncate"
          >
            {periodo}
          </span>
        </div>

        {/* `flex-wrap` pelo mesmo motivo da vitrine, e aqui é conserto de CLASSE e
            não de instância: esta linha passou no gate por sorte de largura (a
            organização de teste tem cinco pessoas), não por estar certa. Com mais
            gente no filtro, ela estoura igual — e o `overflow-x: hidden` corta o
            alternador de visão em silêncio. */}
        <div className="flex flex-wrap items-center gap-3">
          <FiltroDePessoas pessoas={pessoas} isolada={isolada} onIsolar={setIsolada} />
          <div
            data-testid="alternador-de-visao"
            className="flex items-center gap-0.5 rounded-md border border-border bg-surface p-0.5"
          >
            {VISOES.filter((v) => v.id !== "quadro" || temQuadro).map((v) => (
              <button
                key={v.id}
                type="button"
                data-testid={`visao-${v.id}`}
                aria-pressed={visao === v.id}
                onClick={() => setVisao(v.id)}
                className={cn(
                  // `min-h-11 px-3` até `lg` — o alternador de visão media
                  // **24px de altura** em 360px (`py-1` em volta de `text-xs`) …
                  "min-h-11 rounded-sm px-3 py-1 text-xs transition-colors duration-fast ease-out lg:min-h-0 lg:px-2.5",
                  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500",
                  visao === v.id
                    ? "bg-accent font-semibold text-accent-foreground"
                    : "text-text-muted hover:bg-surface-elevated hover:text-text",
                )}
              >
                {t(v.rotulo)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/*
        A CAMADA "DATAS DOS NEGÓCIOS" (#3221) — acima da grade, e não dentro
        dela.

        ─── Por que acima, e não dentro das células ──────────────────────────

        A grade é uma tabela de HORAS × PESSOAS: cada célula é um instante, e o
        que mora nela é compromisso com começo e fim. Um embarque não tem hora —
        ele é um DIA —, e enfiá-lo numa célula de hora obrigaria a escolher uma
        hora que ninguém marcou (09:00? a primeira livre?) e a fazê-lo parecer
        um compromisso, que é justamente o que a camada promete NÃO ser: ela não
        ocupa horário livre, não entra em `crm_find_free_slots` e não manda
        lembrete.

        ─── O que ela NÃO muda no resto da tela ──────────────────────────────

        Desligada (o padrão), ela é um interruptor sem corpo: `agendamentos` da
        grade continua sendo exatamente a mesma lista, nenhuma busca sai, e
        nenhum item é desenhado. É o que o teste de controle mede comparando a
        região da grade com e sem a camada.

        Sem funil com campo de data a prop vem vazia e o componente devolve
        `null` — nesse caso a tela não muda um byte em relação à de antes desta
        entrega.
      */}
      <CamadaDatasDosNegocios
        funis={funisComDatas ?? []}
        janela={janelaDaCamada}
        escolhaInicial={escolhaDaCamada}
        aoEscolher={gravarEscolhaDaCamada}
      />

      {/*
        O HISTÓRICO na tela do produto, e não só na vitrine. Ele aparece mesmo
        sem dado: as quatro abas com contador zero respondem "não há nada" sem
        gastar um clique, e some-lo faria a tela parecer menor do que é.
      */}
      <Sheet
        open={marcando}
        onOpenChange={(aberto) => {
          setMarcando(aberto);
          // Fechar sem confirmar volta ao modo normal — senão o próximo "Novo
          // agendamento" remarcaria o compromisso anterior em silêncio.
          if (!aberto) {
            setRemarcandoId(null);
            setHorarioEscolhido(null);
            // Pelo mesmo motivo das duas linhas acima: um convidado digitado e
            // não usado reapareceria na PRÓXIMA marcação, que é de outro …
            setEmailConvidado("");
            setEnderecoEditado(null);
            setObservacao("");
            // O título livre digitado e não usado é o mesmo caso do convidado:
            setTituloLivre("");
            // E o próprio cliente, que é o pior dos quatro a sobrar:
            reiniciarVinculo();
            // ⛔ E LEVAR A GRADE ATÉ O QUE ACABOU DE NASCER.
            const destino = ancoraAoFecharPainel(marcadoEm, startOfDay);
            if (destino) setAncora(destino);
            setMarcadoEm(null);
          }
        }}
      >
        {/*
          `lg:max-w-[1040px]` — o painel de marcar precisa de 980px para as três
          colunas (contexto 280 + calendário 420 + horários 280), e cabia num
          Sheet de 768px cortando 239px em silêncio.
          
          O `sm:max-w-3xl` fica para as telas menores DE PROPÓSITO: lá o painel
          empilha os horários sob o calendário, então 768px bastam e um Sheet
          maior só roubaria contexto da tela atrás.
        */}
        {/*
          O SHEET ROLA EM TODO BREAKPOINT — é o único rolador vertical do painel.

          Era `lg:overflow-hidden`, com o painel em `lg:flex-1` dividindo a
          altura do Sheet com o formulário acima dele. O formulário é
          `shrink-0` e cresceu (vínculo, tipos, convidado, endereço,
          observação): em janela larga e BAIXA ele come quase toda a altura, o
          painel fica com uma fresta de poucos pixels, e com a janela abaixo de
          ~560px o formulário sozinho passa da caixa — o `overflow-hidden`
          cortava horários e o botão Confirmar EM SILÊNCIO, sem barra.

          Agora o painel tem a altura do próprio conteúdo e quem rola é o Sheet.
          A lista de horários não depende disso: ela tem teto próprio
          (`lg:max-h` em `PainelDeMarcacao`) e rola sozinha.

          ⚠️ `lg:px-3` + `overflow-x-hidden`: em `lg` o painel mede ~982px. Com
          o `p-6` de fábrica, 1024px de janela − 1 de borda − 48 de padding − 15
          de barra vertical clássica = 960px, e o CSS computa `overflow-x:
          visible` como `auto` quando `overflow-y` não é `visible` — nasceria
          barra HORIZONTAL no limiar das três colunas. Com 12px de cada lado
          sobram 984px. O `overflow-x-hidden` é a trava para quando a barra for mais
          larga que 15px; a régua de largura em
          `tests/e2e/agenda-painel-cabe-na-tela.spec.ts` continua medindo o
          painel contra o Sheet, então um transbordo real ainda reprova.
        */}
        <SheetContent
          side="right"
          className="flex w-full flex-col overflow-x-hidden overflow-y-auto sm:max-w-3xl lg:max-w-[1040px] lg:px-3"
        >
          <SheetHeader>
            <SheetTitle>
              {remarcandoId ? t("Reschedule appointment") : t("New appointment")}
            </SheetTitle>
          </SheetHeader>
          <div className="grid shrink-0 gap-3 rounded-lg border p-3 lg:grid-cols-2">
            {!remarcandoId ? (
              <div className="lg:col-span-2">
                <VinculoDaMarcacao
                  contactId={contactId}
                  conversationId={conversationId}
                  onChange={(contact, conversation) => escolherVinculo({ contact, conversation })}
                />
              </div>
            ) : null}
            {tiposIniciais.length > 1 && (
              <div className="lg:col-span-2" data-testid="tipos-de-agendamento">
                <p className="mb-2 text-sm font-medium">{t("Appointment type")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {tiposIniciais.map((opcao) => (
                    <button
                      key={opcao.id}
                      type="button"
                      data-testid={`tipo-${opcao.id}`}
                      aria-pressed={opcao.id === tipo?.id}
                      onClick={() => {
                        escolherTipo(opcao.id);
                        // Tipo novo, local novo — senão a Sala 2 do tipo anterior
                        // viaja para um atendimento online que não tem sala.
                        setEnderecoEditado(null);
                      }}
                      className={cn(
                        "rounded-full border px-3 py-1 text-xs transition-colors duration-fast",
                        opcao.id === tipo?.id
                          ? "border-transparent bg-accent text-accent-foreground"
                          : "border-border text-text-muted hover:border-border-strong hover:text-text",
                      )}
                    >
                      {opcao.nome}
                      <span className="ml-1 tabular-nums opacity-70">{opcao.duracaoMin}min</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!remarcandoId ? (
              /*
               * O TÍTULO LIVRE (#3766) — opcional, e por isso vem ANTES dos
               * outros campos opcionais: é o que a grade mostra no bloco.
               */
              <div className="lg:col-span-2">
                <label className="block" htmlFor="titulo-do-compromisso">
                  {t("Appointment title")}{" "}
                  <span className="font-normal opacity-70">({t("optional")})</span>
                </label>
                <input
                  id="titulo-do-compromisso"
                  data-testid="titulo-do-compromisso"
                  type="text"
                  autoComplete="off"
                  // 200 é o teto do schema da rota (`marcarSchema`): o mesmo
                  // número aqui evita um 422 por uma letra a mais.
                  maxLength={200}
                  value={tituloLivre}
                  onChange={(e) => setTituloLivre(e.target.value)}
                  className="mt-1 w-full rounded-md border border-border bg-surface p-2 outline-hidden focus:border-border-strong"
                  placeholder={t("WO 1234 · Appointment for John")}
                  aria-describedby="ajuda-do-titulo"
                />
                <p id="ajuda-do-titulo" className="mt-1 text-xs text-text-muted">
                  {t("Appears on the calendar and also to the customer, in the reminder and the invitation. When blank, it uses the appointment type's name.")}
                </p>
              </div>
            ) : null}
            {/*
              O CONVIDADO — opcional. O e-mail da ficha do cliente já entra no
              convite do Google; este campo é para outra pessoa (acompanhante).
              Sem os dois, o evento nasce só na agenda do atendente — o lembrete
              do cliente segue no WhatsApp.

              Fica ACIMA do painel de horários de propósito: quem vai convidar
              alguém decide isso ANTES de escolher o horário, e um campo abaixo de
              uma lista rolável de horários é um campo que ninguém vê.
            */}
            <div>
              <label className="block" htmlFor="email-do-convidado">
                {t("Guest email")}{" "}
                <span className="font-normal opacity-70">({t("optional")})</span>
              </label>
              <input
                id="email-do-convidado"
                data-testid="email-do-convidado"
                type="email"
                inputMode="email"
                autoComplete="off"
                value={emailConvidado}
                onChange={(e) => setEmailConvidado(e.target.value)}
                className={cn(
                  // `outline-hidden`, não `outline-none`: no Tailwind 4 os dois
                  // trocaram de significado, e o `outline-none` do v4 apaga o …
                  "mt-1 w-full rounded-md border bg-surface p-2 outline-hidden",
                  emailConvidadoInvalido
                    ? "border-danger focus:border-danger"
                    : "border-border focus:border-border-strong",
                )}
                placeholder={t("client@company.com")}
                aria-invalid={emailConvidadoInvalido || undefined}
                aria-describedby="ajuda-do-convidado"
              />
              <p id="ajuda-do-convidado" className="mt-1 text-xs text-text-muted">
                {emailConvidadoInvalido
                  ? t("Invalid address — check it before scheduling.")
                  : t(
                      "The client with an email on file already gets the invite. Fill this in only if you want to invite someone else.",
                    )}
              </p>
            </div>
            {/*
              A EQUIPE (#4006) — o seletor mínimo, logo abaixo do e-mail digitado
              e pela mesma razão: quem participa se decide ANTES do horário.

              Também na REMARCAÇÃO (o "editar" desta tela): ao abrir, a lista é
              preenchida com a equipe que o compromisso já tem, e o PATCH leva
              só a diferença (`equipeParaSalvar`). Mandar a lista por omissão
              desconvidaria todo mundo a cada remarcação com um 200 mudo; mandar
              a foto inteira faria o Google republicar o evento sem motivo.

              Nem num SERVIÇO: a reserva não grava a equipe e a rota recusa
              `agenda_equipe_no_servico`.
            */}
            {!tipo?.servico ? (
              <fieldset>
                <legend className="block">
                  {t("Team on the appointment")}{" "}
                  <span className="font-normal opacity-70">({t("optional")})</span>
                </legend>
                <p className="mt-1 text-xs text-text-muted">
                  {t(
                    "The owner already gets the invitation. Check who else needs to attend: each person sees the appointment on their own calendar.",
                  )}
                </p>
                <div className="mt-2 flex flex-wrap gap-2" data-testid="convidados-da-equipe">
                  {pessoas.map((pessoa) => {
                    const marcada = convidadosDaEquipe.includes(pessoa.id);
                    const cheio =
                      !marcada && convidadosDaEquipe.length >= MAXIMO_DE_CONVIDADOS_DA_EQUIPE;
                    return (
                      <label
                        key={pessoa.id}
                        className={cn(
                          "inline-flex min-h-11 cursor-pointer items-center rounded-full border px-3 py-1 text-xs lg:min-h-0",
                          marcada
                            ? "border-border-strong bg-surface-elevated"
                            : "border-border bg-surface",
                          cheio && "cursor-not-allowed opacity-50",
                        )}
                        title={cheio ? t("The invitation fits up to 20 team members.") : undefined}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={marcada}
                          disabled={cheio}
                          onChange={() => alternarConvidadoDaEquipe(pessoa.id)}
                        />
                        {pessoa.nome}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
            {!remarcandoId ? (
              <>
                <EnderecoDaMarcacao value={endereco} onChange={setEnderecoEditado} />
                <div>
                  <label className="block" htmlFor="observacao-do-compromisso">
                    {t("Note")}{" "}
                    <span className="font-normal opacity-70">({t("optional")})</span>
                  </label>
                  <textarea
                    id="observacao-do-compromisso"
                    data-testid="observacao-do-compromisso"
                    rows={1}
                    value={observacao}
                    onChange={(e) => setObservacao(e.target.value)}
                    className="mt-1 w-full resize-none rounded-md border bg-surface p-2 outline-hidden"
                    placeholder={t("What the team needs to remember for this time slot")}
                    aria-describedby="ajuda-da-observacao"
                  />
                  <p id="ajuda-da-observacao" className="mt-1 text-xs text-text-muted">
                    {t("Appears in the appointment description.")}
                  </p>
                </div>
              </>
            ) : null}
          </div>
          {tipo && (
            <div className="mt-4 shrink-0">
              <PainelDeMarcacao
                // O mês que abre é o da organização, como a grade ao lado.
                ancora={ancoraLocalDoDia(hojeNaOrganizacao)}
                agora={new Date()}
                responsavel={
                  // O DONO DO TIPO, não o primeiro da lista. A tela dizia "com
                  // <primeira pessoa>" enquanto oferecia a jornada de outra — e …
                  resolverResponsavelDoPainel({
                    pessoas,
                    donoId: tipo.donoId,
                    usuarioId,
                    isoladaId: donoDaMarcacao,
                  })
                }
                tipo={tipo.nome}
                tipoId={tipo.id}
                duracaoMin={duracaoDoCompromisso ?? tipo.duracaoMin}
                /*
                 * A DURAÇÃO É ESCOLHIDA AQUI — na marcação E na remarcação
                 * (issues #3709 e #4450).
                 */
                permiteEscolherDuracao={!tipo.servico}
                onDuracaoMudar={setDuracaoEscolhida}
                // O LOCAL e o FUSO de verdade, que a tela tinha e não passava.
                local={rotuloDoLocal(tipo.localKind, endereco.trim() || tipo.localDetalhes)}
                fuso={horarios?.fuso_da_regra}
                horariosPorDia={horariosPorDia}
                publicouHorarios={horarios?.publicou_horarios ?? true}
                erroAoCarregar={horariosFalharam}
                fusoSuposto={horarios?.fuso_suposto ?? false}
                fontesDefasadas={horarios?.fontes_defasadas}
                googleCoberturaParcial={horarios?.google_cobertura_parcial}
                onMesVisivel={onMesVisivel}
                // `data` do React Query é da chave ATUAL (sem `placeholderData`),
                // então chegou = é do `mesDoPainel`.
                mesCarregado={horarios ? mesDoPainel : null}
                horarioInicial={horarioEscolhido ?? undefined}
                // O ENCAIXE é desta tela, e só dela: aqui quem marca é uma
                // pessoa da equipe com sessão, que é exatamente o ator a quem a …
                permiteEncaixe={podeMarcar}
                // ESTE é o fio que faltava. Sem ele o "Marcado ✓" era estado
                // local do React e nenhuma linha nascia no banco.
                onConfirmar={(instante, duracaoDoAtendimento) => {
                  // ⚠️ SEM `owner_user_id` — EXCETO quando há profissional isolado
                  // no filtro (#4186), e aí ele vai.
                  if (emailConvidadoInvalido) {
                    return Promise.reject(new Error(t("invalid guest email")));
                  }
                  // `|| undefined` e não a string vazia: campo em branco tem de
                  // ficar FORA do corpo, senão o PATCH leria "" como "apague o …
                  const convidado = emailConvidadoLimpo || undefined;
                  if (remarcandoId) {
                    return remarcar
                      .mutateAsync({
                        id: remarcandoId,
                        revision: agendamentos.find((a) => a.id === remarcandoId)?.revision,
                        starts_at: instante,
                        // ⚠️ A DURAÇÃO VAI JUNTO (#4450). O PATCH a preservava e a
                        // tela a escondia:
                        duration_minutes: tipo.servico ? undefined : duracaoDoAtendimento,
                        guest_email: convidado,
                        // SÓ A DIFERENÇA (#4006): `undefined` não mexe na lista, `[]`
                        // tira todo mundo.
                        team_guest_user_ids: equipeParaSalvar(
                          equipeAoAbrir,
                          convidadosDaEquipe,
                          pessoas.map((pessoa) => pessoa.id),
                        ),
                      })
                      .then((r) => {
                        setRemarcandoId(null);
                        setMarcando(false);
                        setEmailConvidado("");
                        setConvidadosDaEquipe([]);
                        setEquipeAoAbrir([]);
                        setEnderecoEditado(null);
                        setObservacao("");
                        return r;
                      });
                  }
                  return marcar
                    .mutateAsync({
                      event_type_id: tipo.id,
                      // O profissional isolado no filtro (#4186) — `null` = todos,
                      // e aí o campo fica fora do corpo (o 422 de #3709).
                      owner_user_id: donoDaMarcacao ?? undefined,
                      contact_id: contactId || undefined,
                      conversation_id: conversationId || undefined,
                      starts_at: instante,
                      // ⚠️ A DURAÇÃO VAI JUNTO (issue #3709). A lista ao lado foi
                      // calculada para ela e a rota a confere como horário livre …
                      duration_minutes: tipo.servico ? undefined : duracaoDoAtendimento,
                      guest_email: convidado,
                      // `undefined` (e não `[]`) quando ninguém foi marcado:
                      team_guest_user_ids:
                        convidadosDaEquipe.length && !tipo.servico
                          ? convidadosDaEquipe
                          : undefined,
                      location_details: endereco.trim(),
                      description: observacao.trim() || undefined,
                      // TÍTULO LIVRE (#3766): digitado, é ele o `title` da linha;
                      title: tituloLivre.trim() || undefined,
                    })
                    .then((r) => {
                      setEmailConvidado("");
                      setConvidadosDaEquipe([]);
                      setEnderecoEditado(null);
                      setObservacao("");
                      setTituloLivre("");
                      // Guardado para o fechamento saber para onde levar a grade.
                      setMarcadoEm(instante);
                      return r;
                    });
                }}
                // "VER NA AGENDA" — o botão que não fazia nada.
                onVerNaAgenda={(instante) => {
                  setAncora(startOfDay(new Date(instante)));
                  setMarcando(false);
                  setRemarcandoId(null);
                }}
              />
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* CANCELAR pede motivo, e o motivo é OBRIGATÓRIO na rota (mínimo 3).
          Não é burocracia: é o que a equipe lê ao ver o horário vago. "Cancelado"
          sem motivo faz alguém ligar para o cliente perguntando o que houve — ou,
          pior, não ligar. */}
      <Sheet
        open={cancelandoId !== null}
        onOpenChange={(aberto) => {
          if (!aberto) setCancelandoId(null);
        }}
      >
        <SheetContent side="right" className="w-full sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{t("Cancel appointment")}</SheetTitle>
          </SheetHeader>
          <div className="mt-4 space-y-3" data-testid="painel-de-cancelamento">
            <p className="text-sm text-text-muted">
              {(() => {
                const alvo = todos.find((a) => a.id === cancelandoId);
                if (!alvo) return t("This appointment is no longer on the list.");
                const quem = alvo.quemSeraAtendido ? ` ${t("of")} ${alvo.quemSeraAtendido}` : "";
                return `${alvo.titulo}${quem}, ${format(
                  dataDeParede(new Date(alvo.comeca), fusoDaAgenda),
                  t("MMMM d, HH:mm"),
                  { locale: localeDaData },
                )}.`;
              })()}
            </p>
            <label
              className="block text-xs font-medium text-text-muted"
              htmlFor="motivo-do-cancelamento"
            >
              {t("Why are you canceling?")}
            </label>
            <textarea
              id="motivo-do-cancelamento"
              data-testid="motivo-do-cancelamento"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              rows={3}
              className="w-full rounded-md border border-border bg-surface p-2 text-sm outline-hidden focus:border-border-strong"
              placeholder={t("The patient asked to reschedule by phone")}
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setCancelandoId(null)}>
                {t("Back")}
              </Button>
              <Button
                size="sm"
                data-testid="confirmar-cancelamento"
                // O mínimo de 3 é o da rota. Desabilitar aqui evita um 422 que a
                // pessoa não tem como prever — o botão diz o que falta pelo estado.
                disabled={motivo.trim().length < 3 || cancelar.isPending}
                onClick={() => {
                  const id = cancelandoId;
                  if (!id) return;
                  void cancelar
                    .mutateAsync({
                      id,
                      revision: agendamentos.find((a) => a.id === id)?.revision,
                      reason: motivo.trim(),
                    })
                    .then(
                      () => setCancelandoId(null),
                      () => undefined,
                    );
                }}
              >
                {cancelar.isPending ? t("Canceling…") : t("Cancel appointment")}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/*
        ⚠️ A LISTA DAQUI NÃO É A MESMA DA GRADE, e a diferença é uma linha.

        `GradeDaAgenda` conhece `origem` e desenha o bloco do Google inerte
        (`disabled`, sem arraste, rótulo "Ocupado"). `HistoricoDaAgenda` NÃO
        conhece origem: ela decide o botão por `disabled={!onRemarcar}`, que é
        uma prop do componente inteiro e não da linha. Passar a mesma lista aos
        dois faz a ocupação do Google chegar em "Próximos" com **Remarcar e
        Cancelar habilitados** — e cancelar responde 404, porque o id é de
        `calendar_external_events` e a rota procura em `calendar_appointments`.

        Medido pela tela em 2026-09-03, na triagem do PR #474:

          DELETE /api/v1/agenda/agendamentos
          → 404 {"error":{"code":"not_found","message":"Agendamento não encontrado."}}
          toast vermelho aos 1,5s, o painel continua aberto, a linha continua na
          lista, e `calendar_external_events.status` segue `confirmed`.

        É o "controle decorativo" que o comentário de `GradeDaAgenda` diz que
        esta base já pagou uma vez, replantado no componente irmão — e o #474 o
        tornou PERMANENTE: antes dele a linha só existia no primeiro frame da
        semana corrente (a semente do servidor) e sumia no primeiro refetch.

        Filtrar é o conserto certo, e não é escolha estética: bloco anônimo do
        Google não é um compromisso NOSSO. Não há o que remarcar, não há o que
        cancelar, e "Ocupado · 15:00–16:00" numa lista de próximos atendimentos
        não informa nada que a grade — que O DESENHA no horário — já não diga
        melhor. A ocupação continua inteira onde ela serve.
      */}
      <HistoricoDaAgenda
        agendamentos={agendamentosAcionaveis}
        pessoas={pessoas}
        agora={new Date()}
        // Mesma régua da grade ao lado: sem isto a lista imprime o relógio do
        // navegador e a MESMA tela diz duas horas para o mesmo compromisso.
        fuso={fusoDaAgenda}
        className="max-h-[320px]"
        // ⚠️ ESTAS DUAS PROPS FALTAVAM, e a ausência tinha cara de permissão.
        // `HistoricoDaAgenda` usa `disabled={!onRemarcar}`;
        onRemarcar={(id) => {
          // A equipe que o compromisso JÁ tem entra no seletor: editar é ver o
          // que está lá, não uma tela em branco que desconvidaria todo mundo no …
          const alvo = agendamentos.find((a) => a.id === id);
          const equipe = alvo?.convidadosDaEquipe ?? [];
          setEquipeAoAbrir(equipe);
          setConvidadosDaEquipe(equipe);
          setTipoDaRemarcacaoId(alvo?.tipoId ?? null);
          setRemarcandoId(id);
          setMarcando(true);
        }}
        onCancelar={(id) => {
          setMotivo("");
          setCancelandoId(id);
        }}
        // E ESTAS DUAS TAMBÉM FALTAVAM — o conserto acima alcançou 2 dos 4
        // botões do MESMO componente, e "Realizado"/"Faltou" ficaram cinzas …
        onConfirmar={(id) =>
          desfecho.mutate({
            id,
            revision: agendamentos.find((a) => a.id === id)?.revision,
            status: "confirmed",
          })
        }
        onRealizado={(id) =>
          desfecho.mutate({
            id,
            revision: agendamentos.find((a) => a.id === id)?.revision,
            status: "completed",
          })
        }
        onFaltou={(id) =>
          desfecho.mutate({
            id,
            revision: agendamentos.find((a) => a.id === id)?.revision,
            status: "no_show",
          })
        }
      />

      {/* ⚠️ O VAZIO NÃO ESCONDE MAIS A GRADE, e o achado veio do CI.
          Isto era um ternário: com zero agendamentos, `EmptyAgenda` entrava NO
          LUGAR de `GradeDaAgenda`. Numa instalação nova — que é o estado de
          primeira impressão — a pessoa abria a Agenda e não via calendário
          NENHUM: sem semana, sem horários, e com o alternador de visão ligado a
          nada, que é controle decorativo.

          A mensagem continua, porque ela é boa: diz de ONDE vem o próximo
          agendamento em vez de constatar a ausência. Ela virou aviso ACIMA da
          grade, e a grade fica.

          Achado porque a cerca nova das três visões passou aqui (banco com
          dados de execuções anteriores) e reprovou no CI, onde o banco nasce
          limpo. O mesmo formato do defeito que `agenda-tela-do-produto` já
          tinha pago: verde por banco sujo. */}
      {agendamentos.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface p-4">
          <EmptyAgenda />
        </div>
      ) : null}
      {/* O PAINEL DO DIA (#4029, saída 3) — leitura, só na visão de dia.
          Ele responde "quantas reservas, quantas pessoas esperadas e quantas
          confirmadas" por turma, num lugar só; confirmar/remarcar continuam no
          card da reserva. Só existe na visão de DIA porque o número é do dia:
          numa semana, "total do dia" seria uma linha por dia e o resumo deixaria
          de responder a pergunta que o painel existe para responder. */}
      {visao === "dia" && tiposIniciais.some((tipo) => tipo.servicoColetivo) ? (
        <PainelDoDia dia={diaLocalISO(ancora, fusoDaAgenda)} fuso={fusoDaAgenda} />
      ) : null}
      {/* A GRADE INTERATIVA — clicar num bloco livre marca ali, arrastar um card
          remarca. Toda a fiação (a consulta de horários da janela desenhada, a
          proposta de remarcação, o otimismo com volta atrás) mora em
          `AgendaInterativa`; aqui fica só o que esta tela já sabia. */}
      <AgendaInterativa
        fuso={fusoDaAgenda}
        visao={visao}
        ancora={ancora}
        agora={new Date()}
        pessoas={pessoas}
        agendamentos={agendamentosDaGrade}
        fechamentos={fechamentosDaGrade}
        recorte={recorteDaGrade}
        tipos={tiposIniciais.map((t) => ({ id: t.id, nome: t.nome, duracaoMin: t.duracaoMin }))}
        tipo={tipoSelecionado ? { id: tipoSelecionado.id, duracaoMin: tipoSelecionado.duracaoMin } : null}
        // O filtro governa também a disponibilidade que a grade pinta (#4186):
        // com a Ana isolada, os blocos "livres" são os da jornada dela.
        donoId={isolada}
        onEscolherTipo={escolherTipo}
        // SEGUNDA PORTA: o clique num bloco livre da grade. Sem `onMarcarEm`, a
        // `AgendaInterativa` não monta a interação, e a grade volta a ser o que …
        onMarcarEm={
          podeMarcar
            ? (instante) => {
                setHorarioEscolhido({
                  instante,
                  // HH:mm no MESMO fuso em que a grade desenhou o clique:
                  rotulo: format(dataDeParede(new Date(instante), fusoDaAgenda), "HH:mm"),
                });
                setRemarcandoId(null);
                setProfissionalDoClique(null);
                // `abrirMarcacao` e não `setMarcando(true)`: clicar num bloco
                // livre abre uma marcação NOVA, e ela nasce com o vínculo da rota.
                abrirMarcacao();
              }
            : undefined
        }
        // A PORTA DO QUADRO (#4186): o mesmo clique num bloco livre, mas a linha
        // diz QUEM atende.
        onMarcarComProfissional={
          podeMarcar
            ? (instante, pessoaId) => {
                setHorarioEscolhido({
                  instante,
                  rotulo: format(dataDeParede(new Date(instante), fusoDaAgenda), "HH:mm"),
                });
                setRemarcandoId(null);
                abrirMarcacao();
                setProfissionalDoClique(pessoaId);
              }
            : undefined
        }
        /*
         * Tocar num card abre o detalhe. A prop já atravessava `AgendaInterativa`
         * e `GradeDaAgenda` e chegava `undefined` aqui:
         */
        onAbrirAgendamento={(id) => {
          const parametros = new URLSearchParams();
          if (tipoSelecionado) parametros.set("tipo", tipoSelecionado.id);
          parametros.set("compromisso", id);
          router.push(`/app/agenda?${parametros.toString()}`);
        }}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
