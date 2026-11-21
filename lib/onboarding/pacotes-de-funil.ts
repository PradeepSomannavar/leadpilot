/** OS QUADROS PRONTOS, POR TIPO DE NEGÓCIO. */
import type { PropostaDeFunil } from "@/lib/onboarding/proposta-de-funil";

export interface PacoteDeFunil {
  id: string;
  /**
   * Como o dono reconhece o próprio negócio nesta lista. Não é o nome do nicho
   * no material de marketing ("vertical de saúde") — é o que ele responderia se …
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
        { nome: "Wants to book", passo: "qualified" },
        { nome: "Choosing a time", passo: "negotiating" },
        { nome: "Appointment booked", passo: "won" },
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
        { nome: "New prospect", passo: "new" },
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
        { nome: "New order", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Understanding the project", passo: "qualifying" },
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
        { nome: "New prospect", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Answering questions", passo: "qualifying" },
        { nome: "Wants to join", passo: "qualified" },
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
        { nome: "Will buy", passo: "qualified" },
        { nome: "Waiting for payment", passo: "negotiating" },
        { nome: "Order paid", passo: "won" },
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
        { nome: "Understanding the need", passo: "qualifying" },
        { nome: "Sent proposal", passo: "qualified" },
        { nome: "Negociando", passo: "negotiating" },
        { nome: "Fechou", passo: "won" },
        { nome: "Didn't close", passo: "lost" },
      ],
    },
  },
] as const;

/** O pacote de último recurso. */
export const PACOTE_PADRAO: PacoteDeFunil =
  PACOTES.find((p) => p.id === "generico") ??
  (() => {
    throw new Error("PACKAGES without the generic package — it's the last resort for the pipeline step");
  })();
