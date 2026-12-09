
import type {
  DirectTableMappedField,
  DirectTableHideWhen,
  DirectTableFieldFilter,
  DirectTableShowOnlyWhen,
  DirectTableFieldType,
} from "./tabela-direta";


export interface DirectTableTemplateField {
  chave: string;
  rotulo: string;
  coluna: string;
  tipo: DirectTableFieldType;
  filtro: DirectTableFieldFilter;
}


export interface DirectTableRecipeTemplate {

  id: string;

  rotulo: string;

  descricao: string;

  tabela: string;

  coluna_id: string;

  coluna_titulo: string;

  campos: DirectTableTemplateField[];

  so_mostrar_quando?: DirectTableShowOnlyWhen;

  esconder_quando?: DirectTableHideWhen;
}


export const JETENGINE_CCT_TEMPLATE: DirectTableRecipeTemplate = {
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


export const BLANK_TEMPLATE: DirectTableRecipeTemplate = {
  id: "em-branco",
  rotulo: "Blank",
  descricao: "Start from scratch: write the table, the columns and map the data the site stores.",
  tabela: "",
  coluna_id: "",
  coluna_titulo: "",
  campos: [],
};


export const DIRECT_TABLE_TEMPLATES: readonly DirectTableRecipeTemplate[] = [
  JETENGINE_CCT_TEMPLATE,
  BLANK_TEMPLATE,
];


export function directTableTemplateFor(id: string): DirectTableRecipeTemplate | undefined {
  return DIRECT_TABLE_TEMPLATES.find((m) => m.id === id);
}


export function templateFields(model: DirectTableRecipeTemplate): DirectTableMappedField[] {
  return model.campos.map((c) => ({
    chave: c.chave,
    rotulo: c.rotulo,
    coluna: c.coluna,
    tipo: c.tipo,
    filtro: c.filtro,
  }));
}
