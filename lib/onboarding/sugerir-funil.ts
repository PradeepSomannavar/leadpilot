/** A SUGESTÃO DO QUADRO — o que se pergunta à IA e o que se faz com a resposta. */
import { extractJsonObjectFromText } from "@/lib/agent-engine/texto/extrair-json-do-texto";
import {
  normalizeProposal,
  validateProposal,
  type PipelineProposal,
} from "@/lib/onboarding/proposta-de-funil";
import { PACKAGES, DEFAULT_PACKAGE, type PipelinePackage } from "@/lib/onboarding/pacotes-de-funil";

/** O que se sabe do negócio quando a sugestão é pedida. */
export interface DealContext {
  /** O nome que o dono deu no primeiro passo. */
  nome: string;
  /** O que ele respondeu quando perguntamos o que o negócio faz. */
  oQueFaz: string;
}

/** Palavras que o próprio dono usaria — não nomes de vertical de mercado. */
const HINTS: Record<string, RegExp> = {
  clinica:
    /\b(cl[ií]nic|consult[óo]ri|dentist|odonto|m[ée]dic|terapeut|psic[óo]log|fisioterap|est[ée]tic|sal[ãa]o|barbear|petshop|veterin[áa]ri|nutricion)/i,
  imobiliaria: /\b(imobili[áa]ri|corret|im[óo]ve|apartament|alugu[ée]|loteament|terren)/i,
  servicos:
    /\b(ag[êe]nci|consultori|advocac|advogad|contabil|arquitet|engenhar|reform|obra|marcenar|servi[çc]o|manuten[çc]|instala[çc])/i,
  curso: /\b(curso|mentori|infoprodut|aula|treinament|workshop|escola|ensino|coach)/i,
  loja: /\b(loja|e-?commerce|revend|distribuidor|atacad|varej|vend[oa] produt|boutique|moda)/i,
};

/** O pacote cujo vocabulário mais se parece com o do negócio. */
export function choosePackageFromText(text: string): PipelinePackage {
  for (const [id, hint] of Object.entries(HINTS)) {
    if (hint.test(text)) {
      const p = PACKAGES.find((x) => x.id === id);
      if (p) return p;
    }
  }
  return DEFAULT_PACKAGE;
}

/** O pedido, em duas partes. */
export function suggestionRequest(
  ctx: DealContext,
  example: PipelinePackage,
): { system: string; prompt: string } {
  const steps = [
    '"new" — just reached out, nobody has replied yet',
    '"contacted" — has already been replied to',
    '"qualifying" — is understanding what the person needs',
    '"qualified" — already knows what to offer',
    '"negotiating" — is settling price, time or terms',
    '"won" — closed (exactly ONE column)',
    '"lost" — didn\'t close (exactly ONE column)',
    "null — a column only a person moves, with no equivalent in the conversation",
  ].join("\n- ");

  return {
    system:
      "You build the customer board for a business that serves people over WhatsApp. Write the way the OWNER talks, not like a sales manual: no \"prospecting\", \"MQL\", \"nurturing\" or \"bottom of the funnel\". Each column is a concrete moment in their conversations. Reply ONLY with the JSON, without comments and without backticks.",
    prompt: [
      `Business: ${ctx.nome}`,
      `What it does: ${ctx.oQueFaz}`,
      "",
      "Build 5 to 7 columns, in the order the customer goes through them.",
      'Each column has "nome" (what appears at the top) and "passo", which says when the agent moves the customer there:',
      `- ${steps}`,
      "",
      `Format example (it's from another business — don't copy the names, adapt them to "${ctx.nome}"):`,
      JSON.stringify({ nome: example.proposta.nome, etapas: example.proposta.etapas }, null, 2),
    ].join("\n"),
  };
}

/** Acha o JSON no que o modelo devolveu. */
export function extractJson(text: string): unknown {
  return extractJsonObjectFromText(text);
}

/** De onde veio o quadro que a tela vai mostrar. A tela DIZ isto à pessoa. */
export type Suggestion =
  | { origem: "ia"; proposta: PipelineProposal }
  | {
      origem: "pacote";
      pacote: PipelinePackage;
      /**
       * Por que não veio da IA. Vai para a tela em português — a pessoa acabou
       * de configurar uma chave e precisa saber se ela está funcionando.
       */
      porque: string;
    };

/** A geração, injetável — é o único ponto que toca a rede. */
export type Generate = (entry: { system: string; prompt: string }) => Promise<string>;

/** Pede o quadro à IA e devolve algo aproveitável em TODOS os desfechos. */
export async function suggestPipeline(ctx: DealContext, generate: Generate): Promise<Suggestion> {
  const example = choosePackageFromText(`${ctx.nome} ${ctx.oQueFaz}`);

  let text: string;
  try {
    text = await generate(suggestionRequest(ctx, example));
  } catch (err) {
    return {
      origem: "pacote",
      pacote: example,
      porque: err instanceof Error ? err.message : String(err),
    };
  }

  const raw = extractJson(text);
  if (!raw || typeof raw !== "object") {
    return { origem: "pacote", pacote: example, porque: "the response didn't come in the expected format" };
  }

  const proposal = normalizeProposal(raw as { nome?: unknown; etapas?: unknown });
  const verdict = validateProposal(proposal);
  if (!verdict.ok) {
    return { origem: "pacote", pacote: example, porque: verdict.erros.join(" ") };
  }

  return { origem: "ia", proposta: verdict.proposta };
}
