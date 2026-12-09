

import type { CADENCE_STATUSES } from "./vocabulario";

export type CadenceStatus = (typeof CADENCE_STATUSES)[number];

export interface EmailStep {
  id: string;
  tipo: "email";
  assunto: string;
  corpo: string;

  mesmaConversa: boolean;
}

export interface WaitStep {
  id: string;
  tipo: "espera";

  diasUteis: number;
}

export type BranchCondition =
  | { tipo: "abriu"; vezes: number; dentroDeDias: number }
  | { tipo: "clicou"; dentroDeDias: number }
  | { tipo: "respondeu"; dentroDeDias: number };

export interface BranchStep {
  id: string;
  tipo: "ramo";
  condicao: BranchCondition;
  sim: Step[];
  nao: Step[];
}

export interface WhatsAppStep {
  id: string;
  tipo: "whatsapp";
  mensagem: string;
}

export interface TaskStep {
  id: string;
  tipo: "tarefa";
  titulo: string;

  prazoDias: number;
}

export type Step = EmailStep | WaitStep | BranchStep | WhatsAppStep | TaskStep;
export type StepType = Step["tipo"];

export type DayOfWeek = "seg" | "ter" | "qua" | "qui" | "sex" | "sab" | "dom";

export interface CadenceConfig {

  tagDoSegmento: string;

  somenteEmailValidado: boolean;

  caixaPadraoId: string | null;
  janela: { inicio: string; fim: string; dias: DayOfWeek[] };
  fuso: string;

  limiteDiarioPorCaixa: number;
  paradas: {
    respondeu: boolean;
    bounce: boolean;
    descadastro: boolean;
    ganhoOuPerdido: boolean;
  };
}

export interface Cadence {
  id: string;
  nome: string;
  status: CadenceStatus;
  configuracao: CadenceConfig;
  passos: Step[];
  criadaEm: string;
  atualizadaEm: string;
}


export interface Outbox {
  id: string;
  endereco: string;
  nomeDoRemetente: string;
  dono: string | null;
  limiteDiario: number;
}
