/** MODELOS DE RECEITA — a configuração de um nicho, PRONTA. */
import type {
  CampoMapeadoTabelaDireta,
  EsconderQuandoTabelaDireta,
  FiltroDeCampoTabelaDireta,
  SoMostrarQuandoTabelaDireta,
  TipoDeCampoTabelaDireta,
} from "./tabela-direta";

/** Um campo do modelo: a chave, o rótulo e a coluna sugerida. */
export interface CampoModeladoTabelaDireta {
  chave: string;
  rotulo: string;
  coluna: string;
  tipo: TipoDeCampoTabelaDireta;
  filtro: FiltroDeCampoTabelaDireta;
}

/** Um modelo pronto para preencher a tela. */
export interface ModeloDeReceitaTabelaDireta {
  /** O id do modelo (o da tela, não o da receita). */
  id: string;
  /** O nome que a pessoa lê. */
  rotulo: string;
  /** A linha de apoio: o que o modelo traz. */
  descricao: string;
  /** A tabela sugerida. */
  tabela: string;
  /** A coluna do id sugerida. */
  coluna_id: string;
  /** A coluna do título sugerida. */
  coluna_titulo: string;
  /** Os campos do modelo. */
  campos: CampoModeladoTabelaDireta[];
  /** Só mostrar quando a coluna é igual a este valor. */
  so_mostrar_quando?: SoMostrarQuandoTabelaDireta;
  /** Esconder quando a coluna está entre estes valores. */
  esconder_quando?: EsconderQuandoTabelaDireta;
}

/** O MODELO "JETENGINE CCT" — tipo de conteúdo próprio do JetEngine. */
export const MODELO_JETENGINE_CCT: ModeloDeReceitaTabelaDireta = {
  id: "jetengine-cct",
  rotulo: "JetEngine — custom content type (CCT)",
  descricao:
    "Flat table wp_jet_cct_<slug>: id (_ID), title (titulo), published only (cct_status = publish) and property fields.",
  tabela: "wp_jet_cct_imovel",
  coluna_id: "_ID",
  coluna_titulo: "titulo",
  campos: [
    { chave: "codigo", rotulo: "Code", coluna: "codigo", tipo: "texto", filtro: "nenhum" },
    { chave: "preco", rotulo: "Selling price", coluna: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "aluguel", rotulo: "Rent", coluna: "aluguel", tipo: "preco", filtro: "maximo" },
    { chave: "condominio", rotulo: "Condo fee", coluna: "condominio", tipo: "preco", filtro: "nenhum" },
    { chave: "quartos", rotulo: "Bedrooms", coluna: "quartos", tipo: "numero", filtro: "minimo" },
    { chave: "suites", rotulo: "Suites", coluna: "suites", tipo: "numero", filtro: "minimo" },
    { chave: "banheiros", rotulo: "Bathrooms", coluna: "banheiros", tipo: "numero", filtro: "nenhum" },
    { chave: "vagas", rotulo: "Parking spaces", coluna: "vagas", tipo: "numero", filtro: "minimo" },
    { chave: "area", rotulo: "Area", coluna: "area", tipo: "numero", filtro: "minimo" },
    { chave: "bairro", rotulo: "Neighborhood", coluna: "bairro", tipo: "texto", filtro: "contem" },
    { chave: "cidade", rotulo: "City", coluna: "cidade", tipo: "texto", filtro: "contem" },
  ],
  so_mostrar_quando: { coluna: "cct_status", valor: "publish" },
  esconder_quando: { coluna: "situacao", valores: ["vendido", "alugado"] },
};

/** O MODELO "EM BRANCO" — a tela sem nada mapeado. */
export const MODELO_EM_BRANCO: ModeloDeReceitaTabelaDireta = {
  id: "em-branco",
  rotulo: "Blank",
  descricao: "Start from scratch: write the table, the columns and map the data the site stores.",
  tabela: "",
  coluna_id: "",
  coluna_titulo: "",
  campos: [],
};

/** Todos os modelos, na ordem em que a tela os oferece. */
export const MODELOS_TABELA_DIRETA: readonly ModeloDeReceitaTabelaDireta[] = [
  MODELO_JETENGINE_CCT,
  MODELO_EM_BRANCO,
];

/** O modelo da tabela direta pelo id, ou undefined. */
export function modeloTabelaDiretaDe(id: string): ModeloDeReceitaTabelaDireta | undefined {
  return MODELOS_TABELA_DIRETA.find((m) => m.id === id);
}

/** Converte o modelo nos campos que a tela edita (o mesmo formato do contrato). */
export function camposDoModelo(modelo: ModeloDeReceitaTabelaDireta): CampoMapeadoTabelaDireta[] {
  return modelo.campos.map((c) => ({
    chave: c.chave,
    rotulo: c.rotulo,
    coluna: c.coluna,
    tipo: c.tipo,
    filtro: c.filtro,
  }));
}
