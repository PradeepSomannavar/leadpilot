


export type RowStatus = {
  readonly valor: string | null;

  readonly semeadoDoEnv: boolean;
} | null;

export type Source = "banco" | "ambiente" | "ausente";

export interface ResolvedValue {
  readonly valor: string | null;
  readonly fonte: Source;
}


function text(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t.length > 0 ? t : null;
}

export function resolver(row: RowStatus, ofEnvironment: string | null): ResolvedValue {
  if (row) return { valor: text(row.valor), fonte: "banco" };
  const ofEnv = text(ofEnvironment);
  return ofEnv === null ? { valor: null, fonte: "ausente" } : { valor: ofEnv, fonte: "ambiente" };
}

export type Seeding = "inserir" | "atualizar" | "nao";


export function needsSeeding(row: RowStatus, ofEnvironment: string | null): Seeding {
  const ofEnv = text(ofEnvironment);
  if (ofEnv === null) return "nao";
  if (!row) return "inserir";
  if (!row.semeadoDoEnv) return "nao";
  return text(row.valor) === ofEnv ? "nao" : "atualizar";
}
