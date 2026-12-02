
import type {
  CampoMapeadoTabelaDireta,
  EsconderQuandoTabelaDireta,
  FiltroDeCampoTabelaDireta,
  SoMostrarQuandoTabelaDireta,
  TipoDeCampoTabelaDireta,
} from "./tabela-direta";


export interface CampoModeladoTabelaDireta {
  chave: string;
  rotulo: string;
  coluna: string;
  tipo: TipoDeCampoTabelaDireta;
  filtro: FiltroDeCampoTabelaDireta;
}


export interface ModeloDeReceitaTabelaDireta {

  id: string;

  rotulo: string;

  descricao: string;

  tabela: string;

  coluna_id: string;

  coluna_titulo: string;

  campos: CampoModeladoTabelaDireta[];

  so_mostrar_quando?: SoMostrarQuandoTabelaDireta;

  esconder_quando?: EsconderQuandoTabelaDireta;
}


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


export const MODELO_EM_BRANCO: ModeloDeReceitaTabelaDireta = {
  id: "em-branco",
  rotulo: "Blank",
  descricao: "Start from scratch: write the table, the columns and map the data the site stores.",
  tabela: "",
  coluna_id: "",
  coluna_titulo: "",
  campos: [],
};


export const MODELOS_TABELA_DIRETA: readonly ModeloDeReceitaTabelaDireta[] = [
  MODELO_JETENGINE_CCT,
  MODELO_EM_BRANCO,
];


export function modeloTabelaDiretaDe(id: string): ModeloDeReceitaTabelaDireta | undefined {
  return MODELOS_TABELA_DIRETA.find((m) => m.id === id);
}


export function camposDoModelo(model: ModeloDeReceitaTabelaDireta): CampoMapeadoTabelaDireta[] {
  return model.campos.map((c) => ({
    chave: c.chave,
    rotulo: c.rotulo,
    coluna: c.coluna,
    tipo: c.tipo,
    filtro: c.filtro,
  }));
}
