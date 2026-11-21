/** OS SINAIS PÚBLICOS DA EMPRESA, como LINHAS do prompt da 1ª mensagem (#4459). */

/** O que a descoberta sabe da empresa além do site (tudo opcional). */
export interface DadosDaFicha {
  rating?: number | null;
  reviews?: number | null;
  socials?: string[] | null;
  /** E.164, como `normalizeProspectPhone` grava. */
  phone?: string | null;
  /** Veredito do canal: o número tem WhatsApp (`Prospect.whatsapp`). */
  whatsapp?: { existe: boolean; verificado_em: string } | null;
}

/** Nota do Google em texto pt-BR: `4.9` → `4,9` (uma casa, sempre). */
function notaEmTexto(nota: number): string {
  return nota.toFixed(1);
}

/** `37 avaliações` / `1 avaliação`. */
function avaliacoesEmTexto(total: number): string {
  return `${total} ${total === 1 ? "review" : "reviews"}`;
}

/** A ficha do Google como UMA frase de fato: "nota 4,9 com 37 avaliações". */
export function fichaDoGoogle(dados: DadosDaFicha): string | null {
  const nota = typeof dados.rating === "number" ? notaEmTexto(dados.rating) : null;
  const total =
    typeof dados.reviews === "number" && Number.isFinite(dados.reviews)
      ? avaliacoesEmTexto(dados.reviews)
      : null;
  if (nota && total) return `rating ${nota} with ${total}`;
  if (nota) return `rating ${nota}`;
  if (total) return total;
  return null;
}

/** O nome da rede a partir da URL publicada na ficha. */
export function nomeDaRede(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host.endsWith("instagram.com")) return "Instagram";
  if (host.endsWith("facebook.com") || host.endsWith("fb.com")) return "Facebook";
  if (host.endsWith("linkedin.com")) return "LinkedIn";
  if (host.endsWith("tiktok.com")) return "TikTok";
  if (host.endsWith("youtube.com") || host.endsWith("youtu.be")) return "YouTube";
  return null;
}

/** As redes como "Instagram: <url>; Facebook: <url>" — só as que existem. */
export function redesComNome(dados: DadosDaFicha): string | null {
  const redes = (dados.socials ?? [])
    .map((url) => {
      const nome = nomeDaRede(url);
      return nome ? `${nome}: ${url}` : url;
    })
    .filter((linha) => linha.trim() !== "");
  return redes.length > 0 ? redes.join("; ") : null;
}

/** O telefone é celular ou fixo, pela régua NACIONAL (E.164 brasileiro). */
export function tipoDeTelefone(phone: string | null | undefined): "celular" | "fixo" | null {
  const digitos = (phone ?? "").replace(/\D/g, "");
  if (!digitos.startsWith("55")) return null;
  if (digitos.length === 13) return "celular";
  if (digitos.length === 12) return "fixo";
  return null;
}

/** `2026-11-12T…` → `12/11/2026`, a mesma data legível do campo `Auditoria`. */
function dataLegivel(iso: string): string {
  return iso.slice(0, 10).split("-").reverse().join("/");
}

/** A linha do telefone — com o WhatsApp quando o CANAL já conferiu o número. */
export function linhaDoTelefone(dados: DadosDaFicha): string | null {
  const tipo = tipoDeTelefone(dados.phone);
  if (!tipo) return null;
  const veredito = dados.whatsapp;
  const rotulo = tipo === "celular" ? "mobile" : "landline";
  if (!veredito) return rotulo;
  const quando = dataLegivel(veredito.verificado_em);
  return `${rotulo} — ${veredito.existe ? "with WhatsApp" : "without WhatsApp"} (checked on ${quando})`;
}

/**
 * As linhas que o prompt recebe, por rótulo de ORIGEM. Vazio quando a ficha não
 * trouxe nada — e aí o prompt manda abrir pela rotina do negócio, sem fingir …
 */
export function sinaisDaEmpresa(dados: DadosDaFicha): Record<string, string> {
  const sinais: Record<string, string> = {};
  const ficha = fichaDoGoogle(dados);
  if (ficha) sinais["Google listing"] = ficha;
  const redes = redesComNome(dados);
  if (redes) sinais["Social profiles"] = redes;
  const telefone = linhaDoTelefone(dados);
  if (telefone) sinais["Phone"] = telefone;
  return sinais;
}
