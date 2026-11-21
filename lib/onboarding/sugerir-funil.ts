/** A SUGESTÃO DO QUADRO — o que se pergunta à IA e o que se faz com a resposta. */
import { extrairObjetoJsonDoTexto } from "@/lib/agent-engine/texto/extrair-json-do-texto";
import {
  normalizarProposta,
  validarProposta,
  type PropostaDeFunil,
} from "@/lib/onboarding/proposta-de-funil";
import { PACOTES, PACOTE_PADRAO, type PacoteDeFunil } from "@/lib/onboarding/pacotes-de-funil";

/** O que se sabe do negócio quando a sugestão é pedida. */
export interface ContextoDoNegocio {
  /** O nome que o dono deu no primeiro passo. */
  nome: string;
  /** O que ele respondeu quando perguntamos o que o negócio faz. */
  oQueFaz: string;
}

/** Palavras que o próprio dono usaria — não nomes de vertical de mercado. */
const PISTAS: Record<string, RegExp> = {
  clinica:
    /\b(cl[ií]nic|consult[óo]ri|dentist|odonto|m[ée]dic|terapeut|psic[óo]log|fisioterap|est[ée]tic|sal[ãa]o|barbear|petshop|veterin[áa]ri|nutricion)/i,
  imobiliaria: /\b(imobili[áa]ri|corret|im[óo]ve|apartament|alugu[ée]|loteament|terren)/i,
  servicos:
    /\b(ag[êe]nci|consultori|advocac|advogad|contabil|arquitet|engenhar|reform|obra|marcenar|servi[çc]o|manuten[çc]|instala[çc])/i,
  curso: /\b(curso|mentori|infoprodut|aula|treinament|workshop|escola|ensino|coach)/i,
  loja: /\b(loja|e-?commerce|revend|distribuidor|atacad|varej|vend[oa] produt|boutique|moda)/i,
};

/** O pacote cujo vocabulário mais se parece com o do negócio. */
export function escolherPacotePorTexto(texto: string): PacoteDeFunil {
  for (const [id, pista] of Object.entries(PISTAS)) {
    if (pista.test(texto)) {
      const p = PACOTES.find((x) => x.id === id);
      if (p) return p;
    }
  }
  return PACOTE_PADRAO;
}

/** O pedido, em duas partes. */
export function pedidoDeSugestao(
  ctx: ContextoDoNegocio,
  exemplo: PacoteDeFunil,
): { system: string; prompt: string } {
  const passos = [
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
      `- ${passos}`,
      "",
      `Format example (it's from another business — don't copy the names, adapt them to "${ctx.nome}"):`,
      JSON.stringify({ nome: exemplo.proposta.nome, etapas: exemplo.proposta.etapas }, null, 2),
    ].join("\n"),
  };
}

/** Acha o JSON no que o modelo devolveu. */
export function extrairJson(texto: string): unknown {
  return extrairObjetoJsonDoTexto(texto);
}

/** De onde veio o quadro que a tela vai mostrar. A tela DIZ isto à pessoa. */
export type Sugestao =
  | { origem: "ia"; proposta: PropostaDeFunil }
  | {
      origem: "pacote";
      pacote: PacoteDeFunil;
      /**
       * Por que não veio da IA. Vai para a tela em português — a pessoa acabou
       * de configurar uma chave e precisa saber se ela está funcionando.
       */
      porque: string;
    };

/** A geração, injetável — é o único ponto que toca a rede. */
export type Gerar = (entrada: { system: string; prompt: string }) => Promise<string>;

/** Pede o quadro à IA e devolve algo aproveitável em TODOS os desfechos. */
export async function sugerirFunil(ctx: ContextoDoNegocio, gerar: Gerar): Promise<Sugestao> {
  const exemplo = escolherPacotePorTexto(`${ctx.nome} ${ctx.oQueFaz}`);

  let texto: string;
  try {
    texto = await gerar(pedidoDeSugestao(ctx, exemplo));
  } catch (err) {
    return {
      origem: "pacote",
      pacote: exemplo,
      porque: err instanceof Error ? err.message : String(err),
    };
  }

  const bruta = extrairJson(texto);
  if (!bruta || typeof bruta !== "object") {
    return { origem: "pacote", pacote: exemplo, porque: "the response didn't come in the expected format" };
  }

  const proposta = normalizarProposta(bruta as { nome?: unknown; etapas?: unknown });
  const veredito = validarProposta(proposta);
  if (!veredito.ok) {
    return { origem: "pacote", pacote: exemplo, porque: veredito.erros.join(" ") };
  }

  return { origem: "ia", proposta: veredito.proposta };
}
