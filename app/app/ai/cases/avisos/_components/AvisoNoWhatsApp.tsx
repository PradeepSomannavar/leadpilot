"use client";
/**
 * "AVISO NO WHATSAPP" — a tela que liga o recurso, prova que ele funciona e diz
 * quando ele NÃO vai disparar.
 *
 * ## As três coisas que esta tela faz, nesta ordem
 *
 * 1. **Diz o estado efetivo** (`AlertasDoAviso`): doze situações em que a
 *    configuração é aceita e nenhum aviso chega. Elas vêm antes do formulário
 *    de propósito — ler "seus números não servem para isso" depois de preencher
 *    tudo é a definição de tela que não avisou.
 * 2. **Salva pelo RPC**, que é quem faz as oito guardas na mesma transação — e
 *    **remove** pelo `DELETE`, a ação que devolve o número à ingestão normal
 *    (issue #3338). As duas são coisas diferentes de propósito: desligar o
 *    switch PRESERVA o número e ele continua interno (o que chega dele não vira
 *    atendimento), remover apaga a configuração e o número volta a ser atendido.
 * 3. **Manda um aviso de teste de verdade**, com o preço escrito antes do
 *    clique: ele gasta uma mensagem do número.
 *
 * ## O seletor filtra por CAPACIDADE, nunca por provedor
 *
 * A lista oferece as conexões com `aceitaMensagemLivre` e, desde a migration
 * 9094, as que só mandam modelo mas têm um modelo aprovado que leva o aviso
 * (`conexaoServeParaAviso`). Para essas, a tela pede o modelo — o aviso vai
 * dentro dele. As duas respostas vêm resolvidas de `lib/channels/` e de
 * `lib/escalacao/modelo-do-aviso.ts`. Esta tela não sabe — e não pode saber — o
 * nome de nenhum provedor: `pnpm lint:channels` reprova, inclusive em comentário.
 *
 * ## `aviso_numero_de_cliente` é uma PERGUNTA
 *
 * O número de aviso vira interno: tudo o que chegar dele para de virar
 * atendimento. Se ele já é um cliente, confirmar significa que as mensagens
 * dessa pessoa somem do CRM. O RPC recusa uma vez; a tela mostra a consequência
 * e reenvia com a confirmação. Não é um modal: um modal é lido como obstáculo e
 * despachado com um clique, e este é o único aviso da tela que apaga
 * atendimento.
 */
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { usePaisDaOrgAtiva } from "@/hooks/auth/AuthProvider";
import { perfilDoPais } from "@/lib/legal/perfil-do-pais";
import {
  useAvisoDeCaso,
  useRemoverAvisoDeCaso,
  useSalvarAvisoDeCaso,
  useTestarAvisoDeCaso,
  type EstadoDoAviso,
} from "@/hooks/ai/useAvisoDeCaso";
import { ApiError } from "@/lib/api/types";
import {
  conexaoServeParaAviso,
  normalizarTelefoneDeAviso,
  telefoneDeAvisoValido,
  type ConexaoParaAviso,
  type MembroDoAvisoNaTela,
} from "@/lib/escalacao/estado-do-aviso";
import { FRASE_DO_ERRO_DO_AVISO } from "@/lib/escalacao/vocabulario-do-aviso";
import { CheckCircle, PaperPlaneTilt, WarningOctagon } from "@/lib/ui/icons";

import { AlertasDoAviso } from "./AlertasDoAviso";
import { EntregasDoAviso } from "./EntregasDoAviso";

/**
 * As duas recusas do teste que NÃO são código de entrega.
 *
 * `espacamento` não existe no vocabulário da tabela de propósito (no motor ele
 * vira adiamento e some), mas aqui há alguém olhando a tela esperando resposta.
 */
const FRASE_EXTRA_DO_TESTE = {
  espacamento:
    "This number sent a message just now. WhatsApp requires an interval between them — try again in a few seconds.",
} as const;

const RASCUNHO_VAZIO = {
  canal: "",
  telefone: "",
  rotulo: "",
  ligado: false,
  respostaWhatsappHabilitada: false,
  /** COMO escolher quem recebe (#3803). `fixo` é o que a instalação já fazia. */
  destinoModo: "fixo" as "fixo" | "responsavel",
  /** `user_id` → WhatsApp do rascunho. Ausente = "não mexi". */
  whatsapps: {} as Record<string, string>,
  /** O modelo aprovado que leva o aviso pela conexão que só manda modelo. */
  modelo: "",
};
type Rascunho = typeof RASCUNHO_VAZIO;

function rascunhoDoEstado(estado: EstadoDoAviso | undefined): Rascunho {
  /**
   * Os números da equipe são carregados SEMPRE — com e sem configuração salva.
   *
   * Era AQUI o defeito da #3935: no ramo `!estado.config` o rascunho voltava com
   * `whatsapps: {}`, os campos apareciam vazios e o envio mandava `null` para
   * cada membro — apagando do banco o WhatsApp de quem a tela nem tinha
   * mostrado. A equipe chega no MESMO GET que a configuração; não há motivo para
   * escondê-la só porque a configuração foi removida.
   */
  const whatsapps = whatsappsDoRascunho(estado);
  if (!estado?.config) return { ...RASCUNHO_VAZIO, whatsapps };
  return {
    canal: estado.config.channel_session_id ?? "",
    telefone: estado.config.telefone,
    rotulo: estado.config.rotulo ?? "",
    ligado: estado.config.ligado,
    respostaWhatsappHabilitada: estado.config.resposta_whatsapp_habilitada,
    destinoModo: estado.config.destino_modo ?? "fixo",
    whatsapps,
    modelo: estado.config.modelo_id ?? "",
  };
}

/**
 * O rascunho dos números da equipe: o que está GRAVADO, e não o que veio da
 * tela — quem não cadastrou aparece com campo vazio, e salvar sem digitar nada
 * não apaga o número de ninguém.
 */
function whatsappsDoRascunho(estado: EstadoDoAviso | undefined): Record<string, string> {
  const mapa: Record<string, string> = {};
  // `?? []`: um estado em cache de antes desta versão não tem `equipe`, e a tela
  // não pode quebrar por causa de um pacote de JS antigo no navegador de alguém.
  for (const membro of estado?.equipe ?? []) mapa[membro.user_id] = membro.whatsapp ?? "";
  return mapa;
}

/**
 * O QUE VAI PARA O BANCO sobre os números da equipe.
 *
 * Só quem a tela MOSTROU viaja. Quem está no rascunho e está sem número vai com
 * `null` — é a afirmação "esta pessoa não tem WhatsApp", e é como se apaga de
 * propósito o número que a pessoa viu e limpou.
 *
 * Membro que o rascunho não conhece sai SEM a chave `whatsapp`: o contrato do
 * banco lê chave ausente como "não fale deste número" e preserva o que está
 * gravado. Inventar `null` para quem não foi exibido é o defeito da #3935 —
 * "a tela não mostrou" não é "a pessoa apagou".
 */
function responsaveisDoRascunho(
  equipe: MembroDoAvisoNaTela[],
  whatsapps: Record<string, string>,
): Array<{ user_id: string; whatsapp?: string | null }> {
  return equipe
    .filter((membro) => Object.prototype.hasOwnProperty.call(whatsapps, membro.user_id))
    .map((membro) => {
      const bruto = (whatsapps[membro.user_id] ?? "").trim();
      return {
        user_id: membro.user_id,
        whatsapp: bruto === "" ? null : normalizarTelefoneDeAviso(bruto),
      };
    });
}

/**
 * O modelo que entra quando a pessoa troca de conexão: o único, se só há um —
 * escolher por ela o que não tem alternativa poupa um clique sem decidir nada.
 * Trocar de conexão sempre descarta o modelo anterior: ele é DAQUELA conexão.
 */
function modeloAoTrocarDeConexao(conexao: ConexaoParaAviso | undefined): string {
  if (!conexao || conexao.aceitaMensagemLivre) return "";
  const modelos = conexao.modelos ?? [];
  return modelos.length === 1 ? modelos[0]!.id : "";
}

export function AvisoNoWhatsApp() {
  const t = useT();
  const { data: estado, isLoading, error } = useAvisoDeCaso();

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !estado) {
    return (
      <Card className="flex items-start gap-3 p-4">
        <WarningOctagon className="mt-0.5 h-5 w-5 shrink-0 text-destructive" weight="duotone" />
        <p className="text-sm">
          {t(
            "Couldn't open this screen right now. Refresh the page; if it keeps happening, let whoever installed the system know.",
          )}
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <AlertasDoAviso avisos={estado.avisos} />

      {/* ⚠️ `key` e não `useEffect`: o formulário é CONTROLADO, e preenchê-lo de
          dentro de um efeito é `setState` em cascata (o ESLint do projeto acusa,
          com razão). Com a chave, ele nasce já preenchido a partir do servidor e
          RENASCE quando o servidor confirma uma gravação — que é exatamente
          quando o rascunho deve ser descartado. Enquanto ninguém salva, o que a
          pessoa está digitando não é atropelado por nenhuma re-consulta. */}
      <FormularioDoAviso key={estado.config?.atualizado_em ?? "sem-configuracao"} estado={estado} />

      {/* F1 da revisão: dizer quando o aviso sai e quando NÃO sai. Sem esta frase,
          a equipe conclui que o sistema parou de avisar quando o cliente responde
          — e passa a não confiar no que chega. Desde a migration 9240 há um aviso
          por resposta do cliente, e a fronteira vencida é o caso em que ele não sai. */}
      <p className="text-xs text-muted-foreground">
        {t(
          "The alert goes out when the assistant opens the case and again when it records the client's reply to what the team asked. If the conversation was reopened or the next step changed in the meantime, this second alert doesn't go out: the case goes back to waiting for you and follow-up continues in the Notification center.",
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          "On handoffs to human support, there's one alert attempt per episode, without a conversation summary. After automatic support resumes, a new handoff can trigger another alert. Check the result in the Alert center; reply to the customer through the CRM.",
        )}
      </p>

      <EntregasDoAviso entregas={estado.entregas} laco={estado.laco} />
    </div>
  );
}

/**
 * O formulário — montado só quando há estado, e reiniciado por `key` a cada
 * gravação confirmada. Ver o comentário na chave acima.
 */
function FormularioDoAviso({ estado }: { estado: EstadoDoAviso }) {
  const t = useT();
  const telefoneExemplo = useTelefoneExemplo();
  const noBrasil = perfilDoPais(usePaisDaOrgAtiva()).codigo === "BR";
  const salvar = useSalvarAvisoDeCaso();
  const testar = useTestarAvisoDeCaso();
  const remover = useRemoverAvisoDeCaso();

  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDoEstado(estado));
  /** A pergunta do número que já é cliente. `null` = não foi feita. */
  const [confirmarContato, setConfirmarContato] = useState<string | null>(null);
  /**
   * A confirmação da REMOÇÃO. Estado próprio, e não o `confirmarContato`: uma é
   * sobre um número que vai ENTRAR (e pode ser cancelada escolhendo outro), a
   * outra sobre a configuração que vai SAIR. Compartilhar as duas faria a
   * primeira pergunta reagir ao clique da segunda.
   */
  const [confirmarRemocao, setConfirmarRemocao] = useState(false);

  // A conexão SALVA fica na lista mesmo quando deixou de servir (o modelo dela
  // voltou para revisão): sem ela o seletor apareceria vazio com uma
  // configuração gravada, e o bloco do modelo não teria onde dizer o que falta.
  const salva = estado.config?.channel_session_id ?? null;
  const oferecidas = estado.conexoes.filter((c) => conexaoServeParaAviso(c) || c.id === salva);
  const telefoneOk = telefoneDeAvisoValido(rascunho.telefone);
  /**
   * Os números da equipe: vazio é ACEITO (a pessoa não cadastrou, e o elo cai
   * para o próximo); preenchido e incompleto NÃO é — salvar um número torto faria
   * o aviso falhar no transporte, longe daqui.
   */
  const numerosDaEquipeOk = Object.values(rascunho.whatsapps).every(
    (n) => n.trim() === "" || telefoneDeAvisoValido(n),
  );
  const equipe = estado.equipe ?? [];
  /**
   * A leitura dos números da equipe FALHOU: `equipe` está vazia por erro, não
   * por falta de gente (o servidor declara isso em `equipe_indisponivel`).
   *
   * Em `responsavel` o destino é o WhatsApp de cada pessoa — configurar isso
   * sem saber quem tem número é configurar às cegas. Aqui a tela diz o que
   * aconteceu e não deixa salvar; o que ela NÃO faz é mandar `null` no lugar
   * dos números que não conseguiu mostrar (#3935, falha aberta).
   */
  const equipeIndisponivel = estado.equipe_indisponivel === true;
  const salvarTravadoPelaEquipe = equipeIndisponivel && rascunho.destinoModo === "responsavel";
  const comNumero = equipe.filter((m) => (rascunho.whatsapps[m.user_id] ?? "").trim() !== "").length;
  const escolhida = oferecidas.find((c) => c.id === rascunho.canal);
  /** A conexão escolhida só manda modelo: o aviso precisa de um (migration 9094). */
  const precisaModelo = escolhida !== undefined && !escolhida.aceitaMensagemLivre;
  const modelosDaConexao = precisaModelo ? (escolhida.modelos ?? []) : [];
  const modeloEscolhido = modelosDaConexao.find((m) => m.id === rascunho.modelo);
  const modeloOk = !precisaModelo || modeloEscolhido !== undefined;
  const podeSalvar =
    rascunho.canal !== "" &&
    telefoneOk &&
    numerosDaEquipeOk &&
    modeloOk &&
    !salvarTravadoPelaEquipe &&
    !salvar.isPending;
  /**
   * O switch, e por que ele NÃO é `estado.pode_ligar` sozinho nem um `||` com o
   * rascunho.
   *
   * `pode_ligar` responde sobre o que está SALVO; o rascunho é o que a pessoa
   * está digitando agora, e ela precisa conseguir ligar junto com a primeira
   * gravação. Mas as duas condições não são alternativas: um `||` destravaria o
   * switch assim que houvesse conexão e número **mesmo sem endereço público** —
   * e aí o aviso nasceria ligado com um link que não abre nada, que é
   * exatamente o que o estado bloqueante existe para impedir.
   *
   * Então: o veto do servidor (endereço público) vale SEMPRE, e sobre ele o
   * rascunho precisa ter uma conexão que serve e um número completo.
   */
  const semEnderecoPublico = estado.avisos.some((a) => a.codigo === "sem_endereco_publico");
  const canalServe = escolhida !== undefined && modeloOk;
  const podeLigar = !semEnderecoPublico && canalServe && telefoneOk;
  const jaSalvo = Boolean(estado.config?.channel_session_id);

  async function enviar(confirma: boolean) {
    try {
      await salvar.mutateAsync({
        channel_session_id: rascunho.canal,
        telefone: rascunho.telefone,
        rotulo: rascunho.rotulo.trim() === "" ? null : rascunho.rotulo.trim(),
        ligado: rascunho.ligado,
        resposta_whatsapp_habilitada: rascunho.respostaWhatsappHabilitada,
        destino_modo: rascunho.destinoModo,
        // Quem foi EXIBIDO, e só: membro fora do rascunho sai sem a chave
        // `whatsapp` (o banco não mexe), e quem foi exibido e está vazio vai com
        // `null` — "apague o meu" continua sendo um gesto explícito (#3935).
        responsaveis: responsaveisDoRascunho(equipe, rascunho.whatsapps),
        // Sempre enviado, inclusive `null`: é o que tira o modelo de uma conexão
        // antiga quando a pessoa troca para uma de texto livre.
        modelo_id: precisaModelo ? rascunho.modelo : null,
        ...(confirma ? { confirma_contato: true } : {}),
      });
      setConfirmarContato(null);
      toast.success(t("Alert saved."));
    } catch (erro) {
      if (erro instanceof ApiError && erro.code === "aviso_numero_de_cliente") {
        setConfirmarContato(erro.message);
        return;
      }
      toast.error(
        erro instanceof ApiError
          ? erro.message
          : t("Couldn't save the alert. Try again."),
      );
    }
  }

  async function mandarTeste() {
    try {
      const r = await testar.mutateAsync();
      if (r.enviado) {
        toast.success(t("Test alert sent. Check the WhatsApp for that number."));
        return;
      }
      const codigo = r.codigo;
      const frase =
        codigo && codigo in FRASE_EXTRA_DO_TESTE
          ? FRASE_EXTRA_DO_TESTE[codigo as keyof typeof FRASE_EXTRA_DO_TESTE]
          : codigo && codigo in FRASE_DO_ERRO_DO_AVISO
            ? FRASE_DO_ERRO_DO_AVISO[codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO]
            : null;
      toast.error(frase ? t(frase) : t("The test alert didn't go out."));
    } catch (erro) {
      toast.error(
        erro instanceof ApiError ? erro.message : t("Couldn't send the test right now."),
      );
    }
  }

  async function removerDestinatario() {
    try {
      await remover.mutateAsync();
      setConfirmarRemocao(false);
      toast.success(t("Recipient removed."));
    } catch (erro) {
      toast.error(
        erro instanceof ApiError
          ? erro.message
          : t("We couldn't remove the recipient. Try again."),
      );
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="conexao">{t("Connection that sends alerts")}</Label>
        <Select
          value={rascunho.canal}
          onValueChange={(v) =>
            setRascunho((r) => ({
              ...r,
              canal: v,
              modelo: modeloAoTrocarDeConexao(oferecidas.find((c) => c.id === v)),
            }))
          }
          disabled={oferecidas.length === 0}
        >
          <SelectTrigger id="conexao" className="w-full sm:w-96">
            <SelectValue placeholder={t("Choose a connected number")} />
          </SelectTrigger>
          <SelectContent>
            {oferecidas.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.aceitaMensagemLivre ? c.nome : `${c.nome} · ${t("approved templates only")}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {t(
            "Listed here are the numbers that can send a message at any time and the official numbers that already have an approved template with one variable.",
          )}
        </p>
      </div>

      {precisaModelo ? (
        <div className="flex flex-col gap-1.5" data-testid="bloco-do-modelo">
          <Label htmlFor="modelo">{t("Approved template that carries the alert")}</Label>
          <Select
            value={rascunho.modelo}
            onValueChange={(v) => setRascunho((r) => ({ ...r, modelo: v }))}
          >
            <SelectTrigger id="modelo" className="w-full sm:w-96">
              <SelectValue placeholder={t("Choose an approved template")} />
            </SelectTrigger>
            <SelectContent>
              {modelosDaConexao.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {`${m.nome} · ${m.idioma}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {modelosDaConexao.length === 0 ? (
            <p className="text-xs text-destructive" data-testid="conexao-sem-modelo">
              {t(
                "This connection has no approved template with one variable. Create one in the number's templates tab, under Connections, or choose another connection.",
              )}
            </p>
          ) : null}
          {modeloEscolhido ? (
            <p
              className="whitespace-pre-line rounded-md border bg-muted/40 p-2 text-xs"
              data-testid="previa-do-modelo"
            >
              {modeloEscolhido.corpo}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t(
              "Outside the 24-hour window this number only sends approved templates. The alert goes inside it, on a single line, in place of the variable. Each alert is a message charged by the official number's platform.",
            )}
          </p>
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="telefone">{t("Number that receives alerts")}</Label>
        <Input
          id="telefone"
          inputMode="tel"
          className="w-full sm:w-72"
          placeholder={telefoneExemplo}
          value={rascunho.telefone}
          onChange={(e) =>
            setRascunho((r) => ({ ...r, telefone: normalizarTelefoneDeAviso(e.target.value) }))
          }
          aria-invalid={rascunho.telefone !== "" && !telefoneOk}
        />
        <p className="text-xs text-muted-foreground">
          {/* A explicação brasileira fica para o Brasil; fora dele, o exemplo do país da organização. */}
          {noBrasil
            ? t("Start with the country code. A cell phone number in Brazil looks like this: +55, area code, and the number.")
            : t("Start with the country code, for example {exemplo}.").replace("{exemplo}", () => telefoneExemplo)}
        </p>
        {rascunho.telefone !== "" && !telefoneOk ? (
          <p className="text-xs text-destructive" data-testid="telefone-invalido">
            {t("This number isn't complete yet.")}
          </p>
        ) : null}
      </div>

      {/* ── PARA QUEM VAI O AVISO (#3803) ────────────────────────────────
          O modo vem ANTES do switch porque ele muda o significado do número
          acima: em `fixo` ele é o destinatário; em `responsavel` ele é o último
          recurso. Ler o número sem saber disso é ler a tela errado. */}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="destino-modo">{t("Who receives the alerts")}</Label>
        <Select
          value={rascunho.destinoModo}
          onValueChange={(v) =>
            setRascunho((r) => ({ ...r, destinoModo: v as Rascunho["destinoModo"] }))
          }
        >
          <SelectTrigger id="destino-modo" className="w-full sm:w-96">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fixo">{t("Always the company number")}</SelectItem>
            <SelectItem value="responsavel">{t("Whoever has the conversation")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {rascunho.destinoModo === "responsavel"
            ? t(
                "The alert goes to whoever has the conversation; if that person has no WhatsApp on file, to the deal owner; then to the contact's portfolio owner. If nobody has one, it goes to the number above.",
              )
            : t("Every alert goes to the number above, as it always has.")}
        </p>
      </div>

      {rascunho.destinoModo === "responsavel" ? (
        <div className="flex flex-col gap-2 rounded-lg border p-3" data-testid="whatsapp-da-equipe">
          <p className="text-sm font-medium">{t("Each team member's WhatsApp")}</p>
          <p className="text-xs text-muted-foreground">
            {t(
              "This is the number that receives the alert when the person is the owner. Without a number, they're skipped — the alert doesn't go without a recipient.",
            )}
          </p>
          <p
            className="text-xs text-muted-foreground"
            data-testid="membro-que-tambem-e-cliente"
          >
            {t(
              "The person may be a customer of the company itself — the team that travels through the agency, for example. In that case the number still receives the alert and keeps coming into the CRM: unlike an internal number, which stops turning into a conversation.",
            )}
          </p>
          {equipeIndisponivel ? (
            <p className="text-xs text-destructive" data-testid="equipe-indisponivel">
              {t(
                "We couldn't read the team's numbers right now. Refresh the page before saving: without them the screen doesn't know who the alerts go to.",
              )}
            </p>
          ) : equipe.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("There are no other people in this organization yet.")}
            </p>
          ) : (
            equipe.map((membro) => {
              const valor = rascunho.whatsapps[membro.user_id] ?? "";
              const ok = valor.trim() === "" || telefoneDeAvisoValido(valor);
              return (
                <div
                  key={membro.user_id}
                  className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                >
                  <span className="w-full truncate text-sm sm:w-44">
                    {membro.nome ?? t("No name")}
                  </span>
                  <Input
                    inputMode="tel"
                    className="w-full sm:w-64"
                    placeholder={telefoneExemplo}
                    value={valor}
                    onChange={(e) =>
                      setRascunho((r) => ({
                        ...r,
                        whatsapps: {
                          ...r.whatsapps,
                          [membro.user_id]: normalizarTelefoneDeAviso(e.target.value),
                        },
                      }))
                    }
                    aria-invalid={!ok}
                    aria-label={membro.nome ?? membro.user_id}
                  />
                  {ok ? null : (
                    <span className="text-xs text-destructive">
                      {t("This number isn't complete yet.")}
                    </span>
                  )}
                </div>
              );
            })
          )}
          {comNumero === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t(
                "Nobody on the team has WhatsApp on file: alerts will keep going to the number above.",
              )}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="resposta-whatsapp-habilitada"
          checked={rascunho.respostaWhatsappHabilitada}
          disabled={!jaSalvo || salvar.isPending}
          onCheckedChange={(v) => setRascunho((r) => ({ ...r, respostaWhatsappHabilitada: v }))}
          aria-label={t("Reply to cases from this WhatsApp")}
        />
        <div className="space-y-1">
          <Label htmlFor="resposta-whatsapp-habilitada" className="text-sm font-medium">
            {t("Reply to cases from this WhatsApp")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t("Lets the number that receives the alerts use RESPONDER or PERGUNTAR. Off by default.")}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="rotulo">{t("What to call this number (optional)")}</Label>
        <Input
          id="rotulo"
          className="w-full sm:w-72"
          maxLength={60}
          placeholder={t("Ana's on-call shift")}
          value={rascunho.rotulo}
          onChange={(e) => setRascunho((r) => ({ ...r, rotulo: e.target.value }))}
        />
      </div>

      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="ligado"
          checked={rascunho.ligado}
          disabled={!podeLigar}
          onCheckedChange={(v) => setRascunho((r) => ({ ...r, ligado: v }))}
          aria-label={t("Receive alerts on WhatsApp")}
        />
        <div className="space-y-1">
          <Label htmlFor="ligado" className="text-sm font-medium">
            {t("Receive alerts on WhatsApp")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "Alerts may go out outside business hours and respect the number's connection and sending limits.",
            )}
          </p>
        </div>
      </div>

      {confirmarContato ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
          data-testid="confirmar-numero-de-cliente"
        >
          <p className="text-sm font-medium">{confirmarContato}</p>
          <p className="text-xs text-muted-foreground">
            {t(
              "This number becomes team-only: whatever it sends will no longer turn into a conversation.",
            )}
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" size="sm" onClick={() => void enviar(true)}>
              {t("Use anyway")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmarContato(null)}>
              {t("Choose another number")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void enviar(false)} disabled={!podeSalvar}>
          {salvar.isPending ? t("Saving…") : t("Save")}
        </Button>
        <Button
          variant="outline"
          onClick={() => void mandarTeste()}
          disabled={!jaSalvo || testar.isPending}
        >
          <PaperPlaneTilt className="mr-2 h-4 w-4" />
          {testar.isPending ? t("Sending…") : t("Send test alert")}
        </Button>
        {testar.data?.enviado ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <CheckCircle className="h-4 w-4" weight="duotone" />
            {t("Sent to")} {testar.data.destinoMascarado}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "The test sends a real message and counts toward that number's daily limit. Save before testing.",
        )}
      </p>

      {/* ── A REMOÇÃO DO DESTINATÁRIO (issue #3338) ────────────────────────
          No FIM do cartão, e não ao lado de Salvar: uma ação que apaga a
          configuração não pode ficar a um clique de distância de quem só queria
          salvar. Só aparece com configuração SALVA — antes disso não há
          destinatário para remover, e um botão que não faz nada ensina a não
          confiar nos botões. */}
      {jaSalvo ? (
        confirmarRemocao ? (
          <div
            className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
            data-testid="confirmar-remocao"
          >
            <p className="text-sm font-medium">{t("Remove the alerts recipient?")}</p>
            <p className="text-xs text-muted-foreground">
              {t(
                "The alert settings are deleted and this number goes back to being a regular number: whatever it sends becomes a support conversation in the Inbox. The delivery history on this screen stays here.",
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                "These also stop going out until you register a number again: handoff-to-human alerts, Calendar alerts that use the same number as cases, and automations with the \"Message to the team\" action.",
              )}
            </p>
            <div className="flex gap-2">
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void removerDestinatario()}
                disabled={remover.isPending}
              >
                {remover.isPending ? t("Removing…") : t("Remove recipient")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmarRemocao(false)}
                disabled={remover.isPending}
              >
                {t("Keep")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setConfirmarRemocao(true)}
            >
              {t("Remove recipient")}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t(
                "Different from turning off alerts: here the number leaves the settings and goes back into the Inbox.",
              )}
            </p>
          </div>
        )
      ) : null}
    </Card>
  );
}
