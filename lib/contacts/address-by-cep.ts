
export const ADDRESS_FIELDS = [
  "zip_code",
  "street",
  "number",
  "complement",
  "district",
  "city",
  "state",
] as const;

export type AddressField = (typeof ADDRESS_FIELDS)[number];

export type ContactAddress = Record<AddressField, string>;

export const EMPTY_ADDRESS: ContactAddress = {
  zip_code: "",
  street: "",
  number: "",
  complement: "",
  district: "",
  city: "",
  state: "",
};

export function normalizeCep(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits.length === 8 ? digits : null;
}

export function formatCep(digitsLocal: string): string {
  const cleanItems = digitsLocal.replace(/\D/g, "");
  if (cleanItems.length !== 8) return digitsLocal;
  return `${cleanItems.slice(0, 5)}-${cleanItems.slice(5)}`;
}

export interface CepLookup {
  cep?: string | null;
  street?: string | null;
  district?: string | null;
  city?: string | null;
  state?: string | null;
}

export function addressFromCep(response: CepLookup): Partial<ContactAddress> {
  const fields: Partial<ContactAddress> = {};
  const cep = normalizeCep(response.cep);
  if (cep) fields.zip_code = formatCep(cep);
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

export function withCepAddress(
  current: ContactAddress,
  responseLocal: CepLookup,
): ContactAddress {
  return { ...current, ...addressFromCep(responseLocal) };
}

export function hasAddress(address: Partial<ContactAddress> | null | undefined): boolean {
  if (!address) return false;
  return ADDRESS_FIELDS.some((field) => Boolean(address[field]?.trim()));
}
