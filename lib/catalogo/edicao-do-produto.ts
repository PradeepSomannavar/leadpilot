import { precoParaCentavos, type Produto } from "@/lib/schemas/produtos";




export interface RascunhoDaEdicao {
  codigo: string;
  nome: string;
  descricao: string;
  marca: string;
  categoria: string;
  capacidade: string;
  preco: string;
  custo: string;
  quantidade: string;
  controla_estoque: boolean;
}


const CRM_ORIGINS = new Set(["manual", "planilha"]);


export function sincronizadoDeOrigem(origin: string): boolean {
  const value = origin.trim().toLowerCase();
  if (value === "") return false;
  return !CRM_ORIGINS.has(value);
}


export function centavosParaTexto(cents: number | null): string {
  if (cents === null) return "";
  const integer = Math.floor(cents / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const decimal = (cents % 100).toString().padStart(2, "0");
  return `${integer},${decimal}`;
}


export function rascunhoDaEdicao(product: Produto): RascunhoDaEdicao {
  return {
    codigo: product.codigo,
    nome: product.nome,
    descricao: product.descricao ?? "",
    marca: product.marca ?? "",
    categoria: product.categoria ?? "",
    capacidade: product.capacidade ?? "",
    preco: centavosParaTexto(product.preco_cents),
    custo: centavosParaTexto(product.custo_cents),
    quantidade: String(product.quantidade),
    controla_estoque: product.controla_estoque,
  };
}

export interface ResultadoDaEdicao {

  corpo: Record<string, unknown>;

  erro?: string;
}

type Translator = (text: string) => string;


export function corpoDaEdicao(
  draft: RascunhoDaEdicao,
  product: Produto,
  t: Translator,
): ResultadoDaEdicao {


  const price = precoParaCentavos(draft.preco);
  if (price === null) return { corpo: {}, erro: t("Invalid price. Write it like this: 5,499.00") };
  const cost = draft.custo.trim() === "" ? null : precoParaCentavos(draft.custo);
  if (draft.custo.trim() !== "" && cost === null) {
    return { corpo: {}, erro: t("Invalid cost.") };
  }



  const code = draft.codigo.trim().replace(/\s+/g, " ");
  const name = draft.nome.trim();
  const description = draft.descricao.trim();
  const brand = draft.marca.trim();
  const category = draft.categoria.trim();
  const capacity = draft.capacidade.trim();
  const quantity = Math.max(0, Math.trunc(Number(draft.quantidade.replace(",", ".")) || 0));

  const body: Record<string, unknown> = {};
  if (code !== product.codigo) body.codigo = code;
  if (name !== product.nome) body.nome = name;
  if (description !== (product.descricao ?? "")) body.descricao = description;
  if (brand !== (product.marca ?? "")) body.marca = brand;
  if (category !== (product.categoria ?? "")) body.categoria = category;
  if (capacity !== (product.capacidade ?? "")) body.capacidade = capacity;
  if (price !== product.preco_cents) body.preco_cents = price;
  if (cost !== product.custo_cents) body.custo_cents = cost;
  if (draft.controla_estoque !== product.controla_estoque) {
    body.controla_estoque = draft.controla_estoque;
  }
  if (quantity !== product.quantidade) body.quantidade = quantity;

  return { corpo: body };
}
