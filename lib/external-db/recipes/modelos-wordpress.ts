
import type {
  MappedCategory,
  MappedField,
  MappedHideWhen,
  FieldFilter,
  CategoryFilter,
  FieldType,
} from "./wordpress-conteudo";


import type { TaxonomyLevel } from "./taxonomia";


export interface TemplateField {
  chave: string;
  rotulo: string;
  meta_key: string;
  tipo: FieldType;
  filtro: FieldFilter;
}


export interface TemplateCategory {
  chave: string;
  rotulo: string;
  taxonomia: string;
  nivel: TaxonomyLevel;
  filtro: CategoryFilter;
}


export interface RecipeTemplate {

  id: string;

  rotulo: string;

  descricao: string;

  post_type: string;

  campos: TemplateField[];

  categorias: TemplateCategory[];

  esconder?: MappedHideWhen;
}


export const REAL_ESTATE_TEMPLATE: RecipeTemplate = {
  id: "imoveis",
  rotulo: "Properties",
  descricao:
    "Code, price, rent, HOA fee, bedrooms, suites, bathrooms, parking spaces and area; neighborhood, city, type and purpose.",
  post_type: "imovel",
  campos: [
    { chave: "codigo", rotulo: "Code", meta_key: "codigo", tipo: "texto", filtro: "nenhum" },
    { chave: "preco", rotulo: "Selling price", meta_key: "preco", tipo: "preco", filtro: "maximo" },
    { chave: "aluguel", rotulo: "Rent", meta_key: "aluguel", tipo: "preco", filtro: "maximo" },
    { chave: "condominio", rotulo: "Condo fee", meta_key: "condominio", tipo: "preco", filtro: "nenhum" },
    { chave: "quartos", rotulo: "Bedrooms", meta_key: "quartos", tipo: "numero", filtro: "minimo" },
    { chave: "suites", rotulo: "Suites", meta_key: "suites", tipo: "numero", filtro: "minimo" },
    { chave: "banheiros", rotulo: "Bathrooms", meta_key: "banheiros", tipo: "numero", filtro: "nenhum" },
    { chave: "vagas", rotulo: "Parking spaces", meta_key: "vagas", tipo: "numero", filtro: "minimo" },
    { chave: "area", rotulo: "Area", meta_key: "area", tipo: "numero", filtro: "minimo" },
  ],
  categorias: [
    { chave: "bairro", rotulo: "Neighborhood", taxonomia: "localizacao", nivel: "filho", filtro: "contem" },
    { chave: "cidade", rotulo: "City", taxonomia: "localizacao", nivel: "raiz", filtro: "contem" },
    { chave: "tipo", rotulo: "Type", taxonomia: "tipo_imovel", nivel: "qualquer", filtro: "contem" },
    { chave: "finalidade", rotulo: "Purpose", taxonomia: "finalidade", nivel: "qualquer", filtro: "igual" },
  ],
  esconder: { meta_key: "status_imovel", valores: ["vendido", "alugado"] },
};


export const BLANK_TEMPLATE: RecipeTemplate = {
  id: "em-branco",
  rotulo: "Blank",
  descricao: "Start from scratch: write the post type and map the data the site stores.",
  post_type: "",
  campos: [],
  categorias: [],
};


export const WORDPRESS_TEMPLATES: readonly RecipeTemplate[] = [REAL_ESTATE_TEMPLATE, BLANK_TEMPLATE];


export function templateFor(id: string): RecipeTemplate | undefined {
  return WORDPRESS_TEMPLATES.find((m) => m.id === id);
}


export function templateFields(model: RecipeTemplate): MappedField[] {
  return model.campos.map((c) => ({
    chave: c.chave,
    rotulo: c.rotulo,
    meta_key: c.meta_key,
    tipo: c.tipo,
    filtro: c.filtro,
  }));
}


export function templateCategories(modelLocal: RecipeTemplate): MappedCategory[] {
  return modelLocal.categorias.map((c) => ({
    chave: c.chave,
    rotulo: c.rotulo,
    taxonomia: c.taxonomia,
    nivel: c.nivel,
    filtro: c.filtro,
  }));
}
