
export const CAMPOS_DO_ENDERECO = [
  "zip_code",
  "street",
  "number",
  "complement",
  "district",
  "city",
  "state",
] as const;

export type CampoDoEndereco = (typeof CAMPOS_DO_ENDERECO)[number];

export type EnderecoDoContato = Record<CampoDoEndereco, string>;

export const ENDERECO_VAZIO: EnderecoDoContato = {
  zip_code: "",
  street: "",
  number: "",
  complement: "",
  district: "",
  city: "",
  state: "",
};

export function normalizarCep(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

export function formatarCep(digitsLocal: string): string {
  const cleanItems = digitsLocal.replace(/\D/g, "");
  if (cleanItems.length !== 8) return digitsLocal;
  return `${cleanItems.slice(0, 5)}-${cleanItems.slice(5)}`;
}

export interface CepConsultado {
  cep?: string | null;
  street?: string | null;
  district?: string | null;
  city?: string | null;
  state?: string | null;
}

export function enderecoDoCep(response: CepConsultado): Partial<EnderecoDoContato> {
  const fields: Partial<EnderecoDoContato> = {};
  const cep = normalizarCep(response.cep);
  if (cep) fields.zip_code = formatarCep(cep);
  const street = response.street?.trim();
  if (street) fields.street = street;
  const district = response.district?.trim();
  if (district) fields.district = district;
  const city = response.city?.trim();
  if (city) fields.city = city;
  const state = response.state?.trim().toUpperCase();
  if (state) fields.state = state;
  return fields;
}

export function comEnderecoDoCep(
  current: EnderecoDoContato,
  responseLocal: CepConsultado,
): EnderecoDoContato {
  return { ...current, ...enderecoDoCep(responseLocal) };
}

export function temEndereco(address: Partial<EnderecoDoContato> | null | undefined): boolean {
  if (!address) return false;
  return CAMPOS_DO_ENDERECO.some((field) => Boolean(address[field]?.trim()));
}
