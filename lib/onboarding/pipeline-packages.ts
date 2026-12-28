
import type { PipelineProposal } from "@/lib/onboarding/pipeline-proposal";

export interface PipelinePackage {
  id: string;

  comoSeApresenta: string;
  proposta: PipelineProposal;
}

export const PACKAGES: readonly PipelinePackage[] = [
  {
    id: "clinica",
    comoSeApresenta: "Clinic, medical office, or salon",
    proposta: {
      nome: "Appointments",
      etapas: [
        { nome: "New contact", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Understanding the case", passo: "qualifying" },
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
      nome: "Prospects",
      etapas: [
        { nome: "New prospect", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Understanding what they're looking for", passo: "qualifying" },
        { nome: "Know what to offer", passo: "qualified" },
        { nome: "Visiting properties", passo: "negotiating" },
        { nome: "Closed the deal", passo: "won" },
        { nome: "Dropped out", passo: "lost" },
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
        { nome: "Negotiating", passo: "negotiating" },
        { nome: "Closed won", passo: "won" },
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
        { nome: "Enrolled", passo: "won" },
        { nome: "Dropped out", passo: "lost" },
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
        { nome: "Choosing a product", passo: "qualifying" },
        { nome: "Will buy", passo: "qualified" },
        { nome: "Waiting for payment", passo: "negotiating" },
        { nome: "Order paid", passo: "won" },
        { nome: "Didn't buy", passo: "lost" },
      ],
    },
  },
  {
    id: "generico",


    comoSeApresenta: "Another type of business",
    proposta: {
      nome: "Clients",
      etapas: [
        { nome: "New contact", passo: "new" },
        { nome: "Already replied", passo: "contacted" },
        { nome: "Understanding the need", passo: "qualifying" },
        { nome: "Sent proposal", passo: "qualified" },
        { nome: "Negotiating", passo: "negotiating" },
        { nome: "Closed won", passo: "won" },
        { nome: "Didn't close", passo: "lost" },
      ],
    },
  },
] as const;


export const DEFAULT_PACKAGE: PipelinePackage =
  PACKAGES.find((p) => p.id === "generico") ??
  (() => {
    throw new Error("PACKAGES without the generic package — it's the last resort for the pipeline step");
  })();
