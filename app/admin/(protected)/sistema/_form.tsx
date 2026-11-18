"use client";

import { useState, useTransition } from "react";

import { updateComportamento } from "@/app/actions/settings/updateComportamento";
import { updateModuloDaInstalacao } from "@/app/actions/settings/updateModuloDaInstalacao";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { caminhoDaPorta, ondeOModuloAparece } from "@/lib/navigation/onde-o-modulo-aparece";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA, ehRecusaDeEscrita } from "@/lib/auth/recusa-de-escrita-de-admin";
import type {
  ChaveDeOrcamentoDaInstalacao,
  ComportamentoDaInstalacao,
} from "@/lib/instalacao/comportamento";
import type { ModuloOpcional, MODULOS_OPCIONAIS_POR_FLAG } from "@/lib/instalacao/modulos";

/** Só os módulos que esta tela liga/desliga — nunca "honorarios" (módulo de
 * tabela, ADR-0002): `updateModuloDaInstalacao` não aceita esse valor, e o tipo
 * aqui existe pra isso dar erro em build, não silenciosamente em runtime. */
type ModuloPorFlag = (typeof MODULOS_OPCIONAIS_POR_FLAG)[number];

/** O marcador das frases da assinatura; fora do JSX porque não é prosa. */
const MOMENTO = "{momento}";

/**
 * O que as últimas entregas do WhatsApp disseram sobre a assinatura (doc 99,
 * opção A), com os instantes já formatados pelo servidor. `null` = a leitura
 * falhou, e a tela não diz nada. A regra do "sim" mora em
 * `lib/channels/assinatura-das-entregas.ts`.
 */
export interface AssinaturaNaTela {
  readonly assinadas: boolean | null;
  readonly ultimaAssinada: string | null;
  readonly ultimaSemAssinatura: string | null;
}

/**
 * Cada interruptor salva na hora, sem botão de confirmar — mesmo desenho do
 * formulário da política de cadastro, e pelo mesmo motivo: é reversível com um
 * clique e o registro de quem trocou (e de qual valor para qual) fica na trilha
 * de auditoria, que é onde a pergunta "por que a IA não parou?" é respondida.
 *
 * A gravação manda o estado INTEIRO das quatro chaves, e não só a que mudou: é
 * um `upsert` de uma linha só, e mandar o estado todo evita que duas telas
 * abertas se sobrescrevam em campos que ninguém tocou.
 */
export function FormularioDeComportamento({
  inicial,
  assinatura = null,
}: {
  inicial: ComportamentoDaInstalacao;
  assinatura?: AssinaturaNaTela | null;
}) {
  const t = useT();
  const [valores, setValores] = useState<ComportamentoDaInstalacao>(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();

  function trocar<K extends keyof ComportamentoDaInstalacao>(
    campo: K,
    valor: ComportamentoDaInstalacao[K],
  ) {
    const anterior = valores;
    setErro(null);
    // Otimista, e com volta explícita no erro: sem a volta, uma falha de
    // gravação deixaria a tela dizendo "desligado" com a proteção ligada — o
    // pior estado possível para uma configuração de comportamento.
    setValores({ ...valores, [campo]: valor });
    startTransition(async () => {
      const r = await updateComportamento({ ...valores, [campo]: valor });
      if (!r.ok) {
        setValores(anterior);
        setErro(t(ehRecusaDeEscrita(r.error) ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error] : "Couldn't save. Try again in a moment."));
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("What this installation does")}</CardTitle>
        <CardDescription>
          {t(
            "Each choice applies to every company here. Whoever manages the server can set a value in the environment file, but it only applies until the first read from the database — from then on, whatever is set here takes over.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="orcamento-de-ia" className="text-base">
              {t("AI spend protection")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "Decides what happens when spend goes past the cap the company chose. It doesn't turn anyone's protection on: it can only loosen it.",
              )}
            </p>
          </div>
          <Select
            value={valores.orcamento_de_ia}
            onValueChange={(v) => trocar("orcamento_de_ia", v as ChaveDeOrcamentoDaInstalacao)}
            disabled={pendente}
          >
            <SelectTrigger id="orcamento-de-ia" className="w-[200px]" aria-label={t("AI spend protection")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="on">{t("Respects each company's cap")}</SelectItem>
              <SelectItem value="avisar">{t("Only warns, never stops the AI")}</SelectItem>
              <SelectItem value="off">{t("Off")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="assinatura-do-webhook" className="text-base">
              {t("Require signature on channel deliveries")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "When on, every webhook delivery must arrive signed with the session secret. Off by default because not every channel server signs: turning it on without the server signing cuts off incoming messages.",
              )}
            </p>
            {assinatura && (
              <div className="space-y-1 text-sm" data-testid="assinatura-das-entregas">
                {assinatura.assinadas === null ? (
                  <p className="text-muted-foreground">
                    {t("No WhatsApp deliveries in the last week to check the signature.")}
                  </p>
                ) : assinatura.assinadas ? (
                  <p>
                    {t("The latest WhatsApp deliveries arrived signed: yes (last one on {momento}).").replace(
                      MOMENTO,
                      assinatura.ultimaAssinada ?? "",
                    )}
                  </p>
                ) : (
                  <>
                    <p>{t("The latest WhatsApp deliveries arrived signed: no.")}</p>
                    {assinatura.ultimaAssinada && (
                      <p className="text-muted-foreground">
                        {t("Last signed: {momento}.").replace(MOMENTO, assinatura.ultimaAssinada)}
                      </p>
                    )}
                  </>
                )}
                {assinatura.ultimaSemAssinatura && (
                  <p className="text-muted-foreground">
                    {t("Last unsigned: {momento}.").replace(MOMENTO, assinatura.ultimaSemAssinatura)}
                  </p>
                )}
                {assinatura.assinadas === true && !valores.exigir_assinatura_no_webhook && (
                  <p className="font-medium" role="status">
                    {t("You can turn it on: WhatsApp already signs.")}
                  </p>
                )}
              </div>
            )}
          </div>
          <Switch
            id="assinatura-do-webhook"
            checked={valores.exigir_assinatura_no_webhook}
            onCheckedChange={(v) => trocar("exigir_assinatura_no_webhook", v)}
            disabled={pendente}
            aria-label={t("Require signature on channel deliveries")}
          />
        </div>

        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="divulgacao-de-pagamento" className="text-base">
              {t("Payment disclosure in support")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "Inject adds the disclosure text to the first message. Block stops the send without it and returns the reason to the model so it can rewrite the message.",
              )}
            </p>
          </div>
          <Select
            value={valores.divulgacao_de_pagamento}
            onValueChange={(v) =>
              trocar("divulgacao_de_pagamento", v as ComportamentoDaInstalacao["divulgacao_de_pagamento"])
            }
            disabled={pendente}
          >
            <SelectTrigger
              id="divulgacao-de-pagamento"
              className="w-[200px]"
              aria-label={t("Payment disclosure in support")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="inject">{t("Inject")}</SelectItem>
              <SelectItem value="veto">{t("Block")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-start justify-between gap-4 rounded-lg border p-4">
          <div className="space-y-1">
            <Label htmlFor="promessa-semantica" className="text-base">
              {t("Promise check before sending")}
            </Label>
            <p className="text-sm text-muted-foreground">
              {t(
                "When on, every send goes through a model check to avoid promising what the company can't deliver. Costs one model call per send.",
              )}
            </p>
          </div>
          <Switch
            id="promessa-semantica"
            checked={valores.promessa_semantica}
            onCheckedChange={(v) => trocar("promessa_semantica", v)}
            disabled={pendente}
            aria-label={t("Promise check before sending")}
          />
        </div>

        {erro && (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Os MÓDULOS OPCIONAIS da instalação — desligados por padrão, e é aqui, e só
 * aqui, que se ligam (doc 24: liga/desliga de configuração geral tem tela, sem
 * `.env`). Mesmo desenho do cartão de cima: salva no clique, volta no erro.
 */
/** Cada módulo, como ele aparece aqui. O texto diz o que ligar ABRE, não só o nome. */
export const MODULOS_NA_TELA: ReadonlyArray<{
  modulo: ModuloPorFlag;
  id: string;
  rotulo: string;
  descricao: string;
  /**
   * Onde o módulo aparece quando ele NÃO cria porta no menu do CRM. Só os que
   * não têm porta declaram; para os outros, `OndeAparece` lê o caminho do
   * próprio menu (`ondeOModuloAparece`) e esta linha não existe.
   *
   * O texto é literal AQUI, e não lido de uma tabela em `lib/`, porque é a
   * forma que as duas catracas de espanhol conseguem ler — a mesma de
   * `descricao`, logo acima. `t()` sobre parâmetro destrinchado
   * (`([k, texto]) => t(texto)`) é reprovado por "parâmetro livre", e `t()`
   * sobre `const` local, por "chave montada em runtime". Quem garante que
   * nenhum módulo fica sem resposta é `tests/unit/porta-do-modulo-ligado.test.tsx`,
   * que cruza esta lista com as portas reais do menu.
   */
  foraDoMenu?: string;
  /**
   * Quando o módulo não cria porta própria mas LIBERA um painel dentro de uma tela que já existe,
   * aqui vai o `href` dessa tela — e o caminho é DERIVADO (`caminhoDaPorta`), nunca escrito.
   *
   * A primeira versão escrevia o caminho dentro do `foraDoMenu`, e errou: dizia
   * "Agente de IA › Credenciais" quando `/app/ai/credentials` também é só-no-hub. Caminho à mão
   * envelhece e ninguém percebe — hoje uma guarda proíbe `›` em `foraDoMenu`.
   */
  painelEm?: string;
}> = [
  {
    modulo: "banco_externo",
    id: "modulo-banco-externo",
    rotulo: "External database",
    descricao:
      "When on, each company can connect another system's database (an ERP, another CRM) for the agent to query. This stores that database's password on this server and opens a connection to it. When off, the screen, the menu, and the agent's tools disappear.",
  },
  {
    modulo: "fluxos_atendimento",
    id: "modulo-fluxos-atendimento",
    rotulo: "Support flows",
    descricao:
      "On, each company can build question scripts that the AI runs during the conversation (name, CPF, interest…), and the answers appear on the client's profile. Off, the screen, the menu, and the script in the AI's conversation disappear.",
  },
  {
    modulo: "propostas",
    id: "modulo-propostas",
    rotulo: "Commercial proposals",
    descricao:
      "When on, each company still needs to turn on the commercial proposal module in its settings — the path appears below. The AI gathers what the customer needs, builds the proposal from the company's templates and the PDF goes out over WhatsApp. When off, no company sees the screen, the menu or the agent's tools.",
  },
  {
    modulo: "crm_b2b",
    id: "modulo-crm-b2b",
    rotulo: "Companies and people (B2B sales)",
    descricao:
      "On, every company gets the CRM's Companies record (legal name and CNPJ, with public data filled in by BrasilAPI), the People who decide within them, with multiple phone numbers, and CSV or Excel spreadsheet import. Looking up a CNPJ sends the number to BrasilAPI. Off, the screens and the menu disappear.",
  },
  {
    modulo: "cobranca",
    id: "modulo-cobranca",
    rotulo: "Billing your customers",
    descricao:
      "When on, you create plans and bill the companies hosted here, with a free trial and automatic suspension for those who don't pay. Existing companies stay exempt; you choose who starts paying. When off, plan limits stop applying and companies suspended for non-payment are released; nothing is canceled at the payment provider.",
    foraDoMenu: "Doesn't add a door to the CRM menu: the screen is Billing, here in Admin.",
  },
  {
    modulo: "login_codex",
    id: "modulo-login-codex",
    rotulo: "Codex subscription login",
    descricao:
      "When on, each company sees in Credentials the panel to connect its own Codex account. Off by default: without this switch nothing appears to companies, and the call fallback is still the organization's API key.",
    foraDoMenu: "Doesn't add a door to the CRM menu: it unlocks a panel in",
    painelEm: "/app/ai/credentials",
  },
  {
    modulo: "setores",
    id: "modulo-setores",
    rotulo: "Service sectors",
    descricao:
      "When on, each company gets a Sectors tab in Team to group attendants by area, and the Service tab shows and filters each one's sector. A conversation with a sector goes only to whoever serves that sector, within its hours; a conversation without a sector keeps going by the number. When off, the tab and the column disappear and distribution goes back to how it was; sectors already registered are kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: it enables a tab in",
    painelEm: "/app/team",
  },
  {
    modulo: "avisos",
    id: "modulo-avisos",
    rotulo: "Team announcements",
    descricao:
      "When on, each company's admin can write an announcement with a title and text, and it arrives as a notification on the devices of team members who turned notifications on. When off, nobody sends announcements; the ones already sent are kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: for now the announcement is sent through the API, at /api/v1/avisos.",
  },  {
    modulo: "conferir_whatsapp",
    id: "modulo-conferir-whatsapp",
    rotulo: "Check WhatsApp in prospecting",
    descricao:
      "When on, prospecting asks WhatsApp, through the company's QR connection, whether each phone found in a search has an account, and those without one are left out of the outreach. The question goes out from the company's number, for every phone found, at any time; bulk lookups like this can draw WhatsApp's attention and put the number at risk. When off, nothing is looked up and outreach works as before.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: the check shows up in the company list at",
    painelEm: "/app/prospecting",
  },
  {
    modulo: "mcp_por_agente",
    id: "modulo-mcp-por-agente",
    rotulo: "External tools per agent",
    descricao:
      "When on, each agent's screen gains the MCP servers section, to connect third-party systems with a fixed key or with each customer's login, who authorizes their own account through a link in the conversation. When off, the section disappears, the agent stops using those servers and the authorization links stop opening; whatever was already registered is kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: it enables a section on each agent's screen, in",
    painelEm: "/app/ai/agents",
  },
  {
    modulo: "cold_call",
    id: "modulo-cold-call",
    rotulo: "Cold Call (call queue)",
    descricao:
      "When on, each company gets the Cold Call screen in the CRM: its own pipeline, list import and calling one lead at a time, through the voice channel when it's paired or through the device's dialer. Contacts who asked not to be contacted, personal contacts and anonymized contacts don't get calls. When off, the screen and the menu entry disappear.",
  },
  {
    modulo: "status_whatsapp",
    id: "modulo-status-whatsapp",
    rotulo: "WhatsApp Status through integrations",
    descricao:
      "When on, a system connected to the MCP server with a write token can post an image to the Status of a number connected by QR code. The image really goes out and disappears after 24 hours. In a contact list, people who asked not to be contacted are left out. For all contacts, the connection must keep the history, and WhatsApp decides who sees it, including people who asked not to be contacted. When off, the tool disappears.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: posting is a tool on the MCP server, with no screen of its own.",
  },
  {
    modulo: "painel_atendimento",
    id: "modulo-painel-atendimento",
    rotulo: "Support dashboard",
    descricao:
      "When on, each company gets the Support dashboard screen under Analytics: who's waiting for a reply, who's being served and who was served today, per number, with what each person already sees in the Inbox. When off, the screen and the menu disappear, and no conversation changes.",
  },
  {
    modulo: "reservas_de_lugar",
    id: "modulo-reservas-de-lugar",
    rotulo: "Place reservations",
    descricao:
      "When on, each company can register a place in the calendar, such as a table, box or court, with capacity in people, and the booking picks the place and says how many people are coming. When off, nobody creates a new place; existing places and bookings are kept.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: for now the place is registered and booked through the API, at /api/v1/agenda/servicos.",
  },
  {
    modulo: "link_de_pagamento",
    id: "modulo-link-de-pagamento",
    rotulo: "Payment link in the conversation",
    descricao:
      "When on, the agent records in a conversation the amount to charge and receives a notification address, which they paste as the Webhook URL when creating the payment link in InfinitePay. When the customer pays, the notification marks the payment as paid and moves the deal to the won stage, if the amount matches what was recorded. When off, nobody records payments and the notifications are refused; payments already recorded stay saved.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: for now the payment is recorded through the API, at /api/v1/conversations/[id]/pagamentos.",
  },
  {
    modulo: "canal_bot",
    id: "modulo-canal-bot",
    rotulo: "Messaging bot (@BotFather)",
    descricao:
      "When on, each company gets a tab in Connections to connect a bot created with @BotFather, by pasting its token. Private conversations with the bot arrive in the Inbox and replies go out through the same bot; groups and campaigns don't go through it. When off, the tab disappears and nobody connects a new bot; a bot already connected keeps serving, and to disconnect it just turn the module on again.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: it enables a tab in",
    painelEm: "/app/connections",
  },
  {
    modulo: "campanha_por_email",
    id: "modulo-campanha-por-email",
    rotulo: "Email campaign (under construction)",
    descricao:
      "This switch can't be turned on yet: email campaigns store the subject, body and audience, but this version doesn't send the email or have unsubscribe and the list of people who asked not to receive it. If it's already on, you can turn it off: the Email option disappears from new campaigns and campaigns already created are kept.",
    foraDoMenu: "Doesn't add a door to the CRM menu: the Email option appears inside Campaigns, when creating a new one.",
  },
  {
    modulo: "revisao_por_km",
    id: "modulo-revisao-por-km",
    rotulo: "Mileage-based service",
    descricao:
      "When on, a pipeline that declares the mileage-based service rule calculates the expected date of the next service when the deal's mileage is entered, through the card, the API, MCP or a script answer, and saves that date in the date field the pipeline chose. When off, the mileage is still saved and no date is calculated; dates already saved stay as they are.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: the rule is declared per pipeline, in pipelines.settings.revisao_por_km, and there is no screen to declare it yet.",
  },
  {
    modulo: "agencias",
    id: "modulo-agencias",
    rotulo: "Agencies manage clients",
    descricao:
      "When on, the company you enable as an agency, in its panel under Companies, creates its clients' companies and enters them to manage, for up to one hour at a time and always with the agency's name in the audit log. Only the agency's administrators enter, and only the companies the agency itself created. When off, nobody enters through the agency, the screens disappear and open sessions stop immediately; the companies created and the links stay stored.",
    foraDoMenu: "Doesn't add an entry to the CRM menu: the company enabled as an agency gets the Client organizations screen, at",
    painelEm: "/app/settings/organizacoes",
  },
  {
    modulo: "catalogo_por_feed",
    id: "modulo-catalogo-por-feed",
    rotulo: "Catalog synced by feed",
    descricao:
      "When on, each company's Products screen gets the Catalog by feed section, where you register the address of the feed the reseller's inventory system publishes. Every 2 hours the server fetches that address, creates new products, updates price and stock for what changed and deactivates what left the feed, without deleting anything. When off, the section disappears, no feed is fetched and nothing in the catalog changes; addresses already registered are kept.",
    foraDoMenu: "Doesn't add a door to the CRM menu: it unlocks a section on the Products screen, in",
    painelEm: "/app/products",
  },
];

/**
 * ONDE O MÓDULO APARECE — a frase que faltava na tela do interruptor.
 *
 * O defeito: quem administra a instalação ligava um módulo aqui, ia ao CRM, não
 * achava nada e concluía que o interruptor não funcionou. Às vezes com razão
 * (dois módulos não criam porta nenhuma no menu do CRM), às vezes sem — a porta
 * existia, dentro de Configurações, onde ninguém procurou.
 *
 * O caminho é LIDO DO MENU (`ondeOModuloAparece`), nunca escrito aqui: uma
 * segunda lista de endereços divergiria na primeira tela que mudasse de grupo, e
 * a tela passaria a mandar o operador para o lugar errado com ar de certeza.
 */
function OndeAparece({
  modulo,
  ligado,
  foraDoMenu,
  painelEm,
}: {
  modulo: ModuloPorFlag;
  ligado: boolean;
  /** JÁ TRADUZIDO por quem chama — ver o comentário no sítio da chamada. */
  foraDoMenu?: string;
  /** `href` da tela que hospeda o painel; o caminho até ela é derivado aqui. */
  painelEm?: string;
}) {
  const t = useT();
  const portas = ondeOModuloAparece(modulo);

  // Sem porta E sem texto declarado é o único estado que a tela não sabe narrar;
  // aí ela cala, em vez de inventar um caminho e mandar o operador procurar no
  // lugar errado. O invariante de `tests/unit/porta-do-modulo-ligado.test.tsx`
  // reprova esse estado na raiz, para nenhum módulo novo chegar assim.
  if (portas.length === 0) {
    if (!foraDoMenu) return null;
    const painel = painelEm ? caminhoDaPorta(painelEm) : null;
    return (
      <p className="text-sm text-muted-foreground wrap-anywhere">
        {foraDoMenu}
        {painel ? (
          <>
            {" "}
            <span className="font-medium text-foreground">
              {t(painel.grupo)} › {painel.hub ? <>{t(painel.hub)} › </> : null}
              {t(painel.label)}
            </span>
            .
          </>
        ) : null}
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground wrap-anywhere">
      {t(ligado ? "Appears in the menu under:" : "When turned on, appears in the menu under:")}{" "}
      {portas.map((porta, i) => (
        <span key={porta.href}>
          {i > 0 && ", "}
          <span className="font-medium text-foreground">
            {/*
              O PASSO DO HUB aparece quando a porta não sobe ao menu lateral — e ele é o conserto
              do relato "liguei e não aparece no CRM": sem ele o texto dizia "CRM › Empresas" e
              mandava procurar no menu diário, onde a porta não está.

              Cada passo passa por `t()` no SÍTIO, sobre o campo do parâmetro de iteração: é a
              forma que a catraca do espanhol resolve. Um array de passos com `t(passo)` seria
              reprovado como "parâmetro livre".
            */}
            {t(porta.grupo)} › {porta.hub ? <>{t(porta.hub)} › </> : null}
            {t(porta.label)}
          </span>
        </span>
      ))}
    </p>
  );
}

export function FormularioDeModulos({
  ligados,
  escondidos,
  suspensasPorCobranca,
}: {
  ligados: readonly ModuloOpcional[];
  /** Módulos que ainda não se ligam nesta versão e estão desligados: ficam sem interruptor. */
  escondidos: readonly ModuloOpcional[];
  /** Spec da cobrança §7(h): quantas o desligar libera. `null` = a contagem falhou. */
  suspensasPorCobranca: number | null;
}) {
  const t = useT();
  const [estado, setEstado] = useState<ReadonlySet<ModuloOpcional>>(new Set(ligados));
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, startTransition] = useTransition();

  function trocar(modulo: ModuloPorFlag, valor: boolean) {
    setErro(null);
    const alternar = (ligar: boolean) =>
      setEstado((atual) => {
        const proximo = new Set(atual);
        if (ligar) proximo.add(modulo);
        else proximo.delete(modulo);
        return proximo;
      });
    alternar(valor);
    startTransition(async () => {
      const r = await updateModuloDaInstalacao({ modulo, ligado: valor });
      if (!r.ok) {
        alternar(!valor);
        setErro(
          t(
            ehRecusaDeEscrita(r.error)
              ? MENSAGEM_DA_RECUSA_DE_ESCRITA[r.error]
              : r.error === "liberacao_falhou"
                ? "Billing stays on: we couldn't release the companies suspended for non-payment, and nothing was changed. Try turning it off again in a moment."
                : "Couldn't save. Try again in a moment.",
          ),
        );
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Optional modules")}</CardTitle>
        <CardDescription>
          {t(
            "Features most installations don't use. When off, they don't appear for any company here.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {MODULOS_NA_TELA.filter((m) => !escondidos.includes(m.modulo)).map((m) => (
          <div key={m.modulo} className="flex items-start justify-between gap-4 rounded-lg border p-4">
            {/* `min-w-0`: sem ele a coluna de texto não encolhe abaixo da palavra
                mais longa (um caminho de API não quebra) e empurra o interruptor
                para fora do cartão no celular. */}
            <div className="min-w-0 space-y-1">
              <Label htmlFor={m.id} className="text-base">
                {t(m.rotulo)}
              </Label>
              <p className="text-sm text-muted-foreground">{t(m.descricao)}</p>
              <OndeAparece
                modulo={m.modulo}
                ligado={estado.has(m.modulo)}
                /* Traduzido AQUI, e não dentro de `OndeAparece`: a catraca do
                   espanhol recusa `t()` sobre parâmetro de função (seria dado de
                   runtime, que não está em dicionário nenhum) e aceita
                   `t(m.campo)` sobre a linha do módulo — a mesma forma de
                   `t(m.descricao)`, logo acima. O componente recebe texto pronto. */
                foraDoMenu={m.foraDoMenu ? t(m.foraDoMenu) : undefined}
                painelEm={m.painelEm}
              />
              {m.modulo === "cobranca" && estado.has("cobranca") && suspensasPorCobranca !== 0 && (
                <p className="text-sm text-warning-fg">
                  {suspensasPorCobranca === null
                    ? t("We couldn't count the companies suspended for non-payment. Turning off releases all of them.")
                    : `${t("Companies suspended for non-payment that will be released when turning off:")} ${suspensasPorCobranca}`}
                </p>
              )}
            </div>
            <Switch
              id={m.id}
              checked={estado.has(m.modulo)}
              onCheckedChange={(valor) => trocar(m.modulo, valor)}
              disabled={pendente}
              aria-label={t(m.rotulo)}
            />
          </div>
        ))}

        {erro && (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
