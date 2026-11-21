/**
 * OS ATALHOS DO CARD (issue #3487) — botões que levam o atendente a OUTRO
 * sistema com o dado do cliente já preenchido:
 */

/** Os esquemas aceitos, em minúsculas e COM os dois-pontos. */
export const ESQUEMAS_DE_ATALHO = ["tel:", "https:", "http:"] as const;
export type EsquemaDeAtalho = (typeof ESQUEMAS_DE_ATALHO)[number];

/**
 * Os ícones que o cadastro oferece — lista FIXA do design system, na mesma
 * ideia de `TIPOS_DE_LINK`:
 */
export const ICONES_DE_ATALHO = [
  "telefone",
  "carrinho",
  "link",
  "boleto",
  "documento",
  "mapa",
  "email",
  "site",
] as const;
export type IconeDeAtalho = (typeof ICONES_DE_ATALHO)[number];

/**
 * Seis é o teto do que cabe numa faixa ao lado do negócio sem virar menu. Acima
 * disso o "atalho" deixa de ser atalho:
 */
export const MAX_ATALHOS = 6;

/** A FORMA do telefone dentro do `tel:` (2ª fatia da #3487). */
export const MODOS_DE_DISCAGEM = ["completo", "sem_pais"] as const;
export type ModoDeDiscagem = (typeof MODOS_DE_DISCAGEM)[number];

export const TAMANHO_MAXIMO_DO_ROTULO = 40;
/** Folgado de propósito: URL de pedido com parâmetros passa de 300 sem esforço. */
export const TAMANHO_MAXIMO_DO_MODELO = 2000;

/**
 * Abaixo disto não é telefone, é fragmento: `tel:+1` abriria o softphone para
 * discar um dígito.
 */
const MINIMO_DE_DIGITOS_NO_TELEFONE = 8;

/** Um atalho COMO ESTÁ no `settings` do funil (sem validação aplicada). */
export interface AtalhoDoCard {
  rotulo: string;
  icone: IconeDeAtalho;
  url: string;
  /**
   * A forma do telefone no `tel:`. AUSENTE = `completo`, que é o comportamento
   * de todo atalho gravado antes desta opção existir — por isso opcional:
   */
  discagem?: ModoDeDiscagem;
}

/** O que a montagem do link precisa saber ALÉM do modelo e dos dados. */
export interface OpcoesDoAtalho {
  discagem?: ModoDeDiscagem;
}

/** Um atalho já validado e com o href montado — o que a tela desenha. */
export interface AtalhoExibivel {
  rotulo: string;
  icone: IconeDeAtalho;
  href: string;
  /** `true` para `http(s):` — abre em aba nova, com `noopener noreferrer`. */
  externo: boolean;
}

/** Os dados do negócio e do contato que os marcadores resolvem. */
export interface DadosDoAtalho {
  telefone?: string | null;
  nome?: string | null;
  email?: string | null;
  documento?: string | null;
  lead?: { id?: string | null; campos?: Record<string, unknown> | null } | null;
  contato?: { id?: string | null; campos?: Record<string, unknown> | null } | null;
}

/** Chaves de campo personalizado que respondem por `{{documento}}`, na ordem. */
const CHAVES_DE_DOCUMENTO = ["documento", "cpf", "cnpj"] as const;

/** Controle (C0 e DEL): o que um navegador pode engolir dentro de um esquema. */
const CONTROLE = /[\u0000-\u001f\u007f]/;

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

/** O esquema declarado no começo do texto, em minúsculas, ou `null`. */
export function esquemaDoModelo(bruto: string | null | undefined): string | null {
  const achado = /^([a-z][a-z0-9+.-]*):/i.exec(texto(bruto));
  const esquema = achado?.[1];
  return esquema ? `${esquema.toLowerCase()}:` : null;
}

/**
 * `true` se o endereço `http(s)` tem marcador na AUTORIDADE (host, porta,
 * usuário) — tudo entre as barras iniciais e o primeiro `/`, `?`, `#` ou `\\`.
 */
function marcadorNoDominio(cauda: string): boolean {
  const autoridade = cauda.replace(/^[/\\]+/, "").split(/[/?#\\]/, 1)[0] ?? "";
  return autoridade.includes("{{");
}

const MARCADOR = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/** O modelo de link passa na régua? (gravação E renderização usam ESTA função.) */
export function modeloAceito(bruto: string | null | undefined): boolean {
  const modelo = texto(bruto);
  if (!modelo || modelo.length > TAMANHO_MAXIMO_DO_MODELO) return false;
  if (CONTROLE.test(modelo)) return false;

  const esquema = esquemaDoModelo(modelo);
  if (!esquema || !(ESQUEMAS_DE_ATALHO as readonly string[]).includes(esquema)) return false;

  const cauda = modelo.slice(esquema.length);
  if (cauda.trim() === "") return false;
  if (esquema === "http:" || esquema === "https:") {
    if (!cauda.startsWith("//")) return false;
    if (marcadorNoDominio(cauda)) return false;
  }

  return true;
}

/** O CÓDIGO da recusa, não a frase. `null` = passa. */
export type RecusaDoModelo =
  | "vazio"
  | "longo"
  | "invisivel"
  | "sem_esquema"
  | "esquema_proibido"
  | "sem_destino"
  | "sem_barras"
  | "marcador_no_dominio";

export function motivoDaRecusaDoModelo(
  bruto: string | null | undefined,
): RecusaDoModelo | null {
  const modelo = texto(bruto);
  if (!modelo) return "vazio";
  if (modelo.length > TAMANHO_MAXIMO_DO_MODELO) return "longo";
  if (CONTROLE.test(modelo)) return "invisivel";
  const esquema = esquemaDoModelo(modelo);
  if (!esquema) return "sem_esquema";
  if (!(ESQUEMAS_DE_ATALHO as readonly string[]).includes(esquema)) return "esquema_proibido";
  const cauda = modelo.slice(esquema.length);
  if (cauda.trim() === "") return "sem_destino";
  if (esquema === "http:" || esquema === "https:") {
    if (!cauda.startsWith("//")) return "sem_barras";
    if (marcadorNoDominio(cauda)) return "marcador_no_dominio";
  }
  return null;
}

/** Os marcadores escritos no modelo, na ordem em que aparecem, em minúsculas. */
export function marcadoresDoModelo(bruto: string | null | undefined): string[] {
  const modelo = texto(bruto);
  const saida: string[] = [];
  for (const achado of modelo.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) {
    const escrito = achado[1];
    if (!escrito) continue;
    const chave = escrito.toLowerCase();
    if (!saida.includes(chave)) saida.push(chave);
  }
  return saida;
}

/** Telefone → o que pode entrar num `tel:`: `+` e dígitos, nada mais. */
export function normalizarTelefoneParaTel(
  bruto: string | null | undefined,
  modo: ModoDeDiscagem = "completo",
): string | null {
  const original = texto(bruto);
  if (!original) return null;
  const digitos = original.replace(/\D/g, "");
  if (digitos.length < MINIMO_DE_DIGITOS_NO_TELEFONE) return null;
  const semPais = modo === "sem_pais";
  const alvo = semPais ? semOCodigoDoPais(digitos) : digitos;
  if (alvo.length < MINIMO_DE_DIGITOS_NO_TELEFONE) return null;
  // `+` sem país é link inválido: em `sem_pais`, o número é só dígitos.
  return !semPais && original.startsWith("+") ? `+${alvo}` : alvo;
}

/** Tira o código do país brasileiro, e SÓ ele. */
function semOCodigoDoPais(digitos: string): string {
  if (!digitos.startsWith("55")) return digitos;
  if (digitos.length !== 12 && digitos.length !== 13) return digitos;
  const ddd = digitos.slice(2, 4);
  if (!/^[1-9][0-9]$/.test(ddd)) return digitos;
  return digitos.slice(2);
}

function campoDe(
  campos: Record<string, unknown> | null | undefined,
  chave: string,
): string | null {
  const valor = campos?.[chave];
  if (typeof valor === "string" && valor.trim()) return valor.trim();
  // Número não é texto, mas "loja 12" existe: `number` e `boolean` viram string
  // só para o valor entrar no link — o que NÃO se faz é transformar objeto …
  if (typeof valor === "number" || typeof valor === "boolean") return String(valor);
  return null;
}

function documentoDoContato(dados: DadosDoAtalho): string | null {
  const declarado = texto(dados.documento);
  if (declarado) return declarado;
  for (const chave of CHAVES_DE_DOCUMENTO) {
    const achado =
      campoDe(dados.contato?.campos, chave) ??
      campoDe(dados.lead?.campos, chave);
    if (achado) return achado;
  }
  return null;
}

/** O valor de UM marcador, ou `null` quando o dado não existe. */
export function valorDoMarcador(
  chave: string,
  dados: DadosDoAtalho,
  opcoes: OpcoesDoAtalho = {},
): string | null {
  const k = chave.trim().toLowerCase();

  if (k === "telefone") return normalizarTelefoneParaTel(dados.telefone, opcoes.discagem);
  if (k === "nome") return texto(dados.nome) || null;
  if (k === "primeiro_nome") {
    const nome = texto(dados.nome);
    return nome ? (nome.split(/\s+/)[0] ?? null) : null;
  }
  if (k === "email") {
    const email = texto(dados.email);
    // Sem `@` não é e-mail: jogar o lixo na URL só produz um link que falha do
    // lado de lá, e o botão existiria para não funcionar.
    return email.includes("@") ? email : null;
  }
  if (k === "documento") return documentoDoContato(dados);

  if (k === "lead.id") return texto(dados.lead?.id) || null;
  if (k === "contact.id" || k === "contato.id") return texto(dados.contato?.id) || null;

  if (k.startsWith("lead.")) return campoDe(dados.lead?.campos, k.slice("lead.".length));
  if (k.startsWith("contact.")) return campoDe(dados.contato?.campos, k.slice("contact.".length));
  if (k.startsWith("contato.")) return campoDe(dados.contato?.campos, k.slice("contato.".length));

  return campoDe(dados.lead?.campos, k) ?? campoDe(dados.contato?.campos, k);
}

/** Preenche a cauda do modelo. `null` se ALGUM marcador ficou sem valor. */
function preencher(
  cauda: string,
  dados: DadosDoAtalho,
  codificar: boolean,
  opcoes: OpcoesDoAtalho = {},
): string | null {
  let faltou = false;
  const saida = cauda.replace(MARCADOR, (_literal, bruto: string) => {
    const valor = valorDoMarcador(bruto, dados, opcoes);
    if (valor === null) {
      faltou = true;
      return "";
    }
    return codificar ? encodeURIComponent(valor) : valor;
  });
  return faltou ? null : saida;
}

/** O `href` do clique, ou `null`. `null` = o botão não aparece. */
export function montarHref(
  modelo: string | null | undefined,
  dados: DadosDoAtalho,
  opcoes: OpcoesDoAtalho = {},
): string | null {
  if (!modeloAceito(modelo)) return null;
  const inteiro = texto(modelo);
  const esquema = esquemaDoModelo(inteiro);
  if (!esquema) return null;
  const cauda = inteiro.slice(esquema.length);

  let href: string;
  if (esquema === "tel:") {
    const cru = preencher(cauda, dados, false, opcoes);
    if (cru === null) return null;
    const telefone = normalizarTelefoneParaTel(cru, opcoes.discagem);
    if (!telefone) return null;
    href = `tel:${telefone}`;
  } else {
    const cru = preencher(cauda, dados, true, opcoes);
    if (cru === null) return null;
    href = `${esquema}${cru}`;
  }

  // A régua de novo, agora sobre o que vai para o DOM.
  if (!modeloAceito(href)) return null;

  if (esquema !== "tel:") {
    // Endereço que o parser recusa (ou sem ponto no host) abriria uma aba de
    // erro: melhor o botão não existir.
    try {
      const url = new URL(href);
      if (!url.hostname.includes(".")) return null;
      // O host do clique é o host do MODELO. Os marcadores viram um texto fixo
      // para ler o host que quem configurou o funil escreveu;
      const doModelo = new URL(`${esquema}${cauda.replace(MARCADOR, "x")}`);
      if (url.host !== doModelo.host) return null;
    } catch {
      return null;
    }
  }
  return href;
}

/** O que a tela desenha: só atalho válido E com TODOS os marcadores resolvidos. */
export function atalhosParaExibir(
  atalhos: unknown,
  dados: DadosDoAtalho,
): AtalhoExibivel[] {
  const lista = Array.isArray(atalhos) ? atalhos : [];
  const saida: AtalhoExibivel[] = [];
  for (const item of lista.slice(0, MAX_ATALHOS)) {
    const atalho = lerAtalho(item);
    if (!atalho) continue;
    const href = montarHref(atalho.url, dados, { discagem: atalho.discagem });
    if (!href) continue;
    saida.push({
      rotulo: atalho.rotulo,
      icone: atalho.icone,
      href,
      externo: !href.startsWith("tel:"),
    });
  }
  return saida;
}

/** Um item do jsonb → `AtalhoDoCard`, ou `null` se não tem forma de atalho. */
export function lerAtalho(item: unknown): AtalhoDoCard | null {
  if (!item || typeof item !== "object") return null;
  const bruto = item as { rotulo?: unknown; icone?: unknown; url?: unknown; discagem?: unknown };
  const rotulo = texto(bruto.rotulo);
  const url = texto(bruto.url);
  if (!rotulo || rotulo.length > TAMANHO_MAXIMO_DO_ROTULO) return null;
  if (!(ICONES_DE_ATALHO as readonly string[]).includes(String(bruto.icone))) return null;
  if (!url) return null;
  const atalho: AtalhoDoCard = { rotulo, icone: bruto.icone as IconeDeAtalho, url };
  // Valor fora da lista não é erro de segurança (não vira href): volta como
  // ausente, que é o comportamento padrão. Só o que foi escolhido na tela entra.
  if ((MODOS_DE_DISCAGEM as readonly string[]).includes(String(bruto.discagem))) {
    atalho.discagem = bruto.discagem as ModoDeDiscagem;
  }
  return atalho;
}

/** Os atalhos cadastrados neste funil, na ordem gravada. */
export function atalhosDoFunil(settings: unknown): AtalhoDoCard[] {
  const bruto = (settings as { atalhos?: unknown } | null | undefined)?.atalhos;
  if (!Array.isArray(bruto)) return [];
  const saida: AtalhoDoCard[] = [];
  for (const item of bruto.slice(0, MAX_ATALHOS)) {
    const atalho = lerAtalho(item);
    if (atalho) saida.push(atalho);
  }
  return saida;
}
