/**
 * OS QUADROS PRONTOS, POR TIPO DE NEGÓCIO.
 *
 * Existem por duas razões, e a segunda é a que importa mais:
 *
 * 1. São o PLANO B. Quando a chave de IA não está no lugar, não tem saldo, ou o
 *    provedor devolve algo que não vira funil, o passo continua entregando um
 *    quadro que faz sentido — em vez de devolver a pessoa ao funil de
 *    e-commerce que o gatilho semeou. Falhar fechado na ação, aberto na
 *    informação: a tela diz que a sugestão não veio e mostra os prontos.
 *
 * 2. São a RÉGUA. É contra estes exemplos que a sugestão da IA é pedida e
 *    comparada. Sem um alvo concreto, "sugira um funil" devolve cinco colunas
 *    com nomes de manual de vendas ("Prospecção", "MQL", "Fundo de funil") que
 *    não são o que o dono de uma clínica chama as coisas.
 *
 * ⚠️ TODA ETAPA CARREGA O PASSO. Um pacote que só desse os nomes trocaria um
 * quadro errado por um quadro certo e igualmente parado — ver o cabeçalho de
 * `proposta-de-funil.ts` para a medição.
 */
import type { PropostaDeFunil } from "@/lib/onboarding/proposta-de-funil";

export interface PacoteDeFunil {
  id: string;
  /**
   * Como o dono reconhece o próprio negócio nesta lista. Não é o nome do nicho
   * no material de marketing ("vertical de saúde") — é o que ele responderia se
   * alguém perguntasse o que ele faz.
   */
  comoSeApresenta: string;
  proposta: PropostaDeFunil;
}

export const PACOTES: readonly PacoteDeFunil[] = [
  {
    id: "clinica",
    comoSeApresenta: "Clinic, medical office, or salon",
    proposta: {
      nome: "Appointments",
      etapas: [
        { nome: "New contact", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Entendendo o caso", passo: "qualifying" },
        { nome: "Quer agendar", passo: "qualified" },
        { nome: "Choosing a time", passo: "negotiating" },
        { nome: "Consulta marcada", passo: "won" },
        { nome: "Won't book", passo: "lost" },
      ],
    },
  },
  {
    id: "imobiliaria",
    comoSeApresenta: "Real estate agency or broker",
    proposta: {
      nome: "Interessados",
      etapas: [
        { nome: "Novo interessado", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Understanding what they're looking for", passo: "qualifying" },
        { nome: "Know what to offer", passo: "qualified" },
        { nome: "Visiting properties", passo: "negotiating" },
        { nome: "Closed the deal", passo: "won" },
        { nome: "Desistiu", passo: "lost" },
      ],
    },
  },
  {
    id: "servicos",
    comoSeApresenta: "Services, agency, or construction",
    proposta: {
      nome: "Quotes",
      etapas: [
        { nome: "Pedido novo", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Entendendo o projeto", passo: "qualifying" },
        { nome: "Quote sent", passo: "qualified" },
        { nome: "Negociando", passo: "negotiating" },
        { nome: "Fechou", passo: "won" },
        { nome: "Didn't close", passo: "lost" },
      ],
    },
  },
  {
    id: "curso",
    comoSeApresenta: "Course, mentorship, or info product",
    proposta: {
      nome: "Enrollments",
      etapas: [
        { nome: "Novo interessado", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Answering questions", passo: "qualifying" },
        { nome: "Quer entrar", passo: "qualified" },
        { nome: "Settling the terms", passo: "negotiating" },
        { nome: "Matriculado", passo: "won" },
        { nome: "Desistiu", passo: "lost" },
      ],
    },
  },
  {
    id: "loja",
    comoSeApresenta: "Store — online or brick-and-mortar",
    proposta: {
      nome: "Sales",
      etapas: [
        { nome: "New contact", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Escolhendo o produto", passo: "qualifying" },
        { nome: "Vai levar", passo: "qualified" },
        { nome: "Aguardando pagamento", passo: "negotiating" },
        { nome: "Pedido pago", passo: "won" },
        { nome: "Didn't buy", passo: "lost" },
      ],
    },
  },
  {
    id: "generico",
    // Último de propósito: quem não se reconhece em nenhum dos outros já leu
    // todos antes de chegar aqui.
    comoSeApresenta: "Another type of business",
    proposta: {
      nome: "Clients",
      etapas: [
        { nome: "New contact", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Entendendo a necessidade", passo: "qualifying" },
        { nome: "Sent proposal", passo: "qualified" },
        { nome: "Negociando", passo: "negotiating" },
        { nome: "Fechou", passo: "won" },
        { nome: "Didn't close", passo: "lost" },
      ],
    },
  },
] as const;

/**
 * O pacote de último recurso.
 *
 * Existe como CONSTANTE e não como `PACOTES[0]` porque quem chama precisa de uma
 * garantia de que sempre há um: um índice fixo numa lista editável é a promessa
 * que se quebra na primeira reordenação, e o desfecho seria uma tela de
 * onboarding com `undefined` no lugar do quadro.
 */
export const PACOTE_PADRAO: PacoteDeFunil =
  PACOTES.find((p) => p.id === "generico") ??
  (() => {
    throw new Error("PACKAGES without the generic package — it's the last resort for the pipeline step");
  })();
