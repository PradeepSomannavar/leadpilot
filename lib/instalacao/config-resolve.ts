


export type EstadoDaLinha = {
  readonly valor: string | null;

  readonly semeadoDoEnv: boolean;
} | null;

export type Fonte = "banco" | "ambiente" | "ausente";

export interface ValorResolvido {
  readonly valor: string | null;
  readonly fonte: Fonte;
}


function text(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t.length > 0 ? t : null;
}

export function resolver(row: EstadoDaLinha, ofEnvironment: string | null): ValorResolvido {
  if (row) return { valor: text(row.valor), fonte: "banco" };
  const ofEnv = text(ofEnvironment);
  return ofEnv === null ? { valor: null, fonte: "ausente" } : { valor: ofEnv, fonte: "ambiente" };
}

export type Semeadura = "inserir" | "atualizar" | "nao";


export function precisaSemear(row: EstadoDaLinha, ofEnvironment: string | null): Semeadura {
  const ofEnv = text(ofEnvironment);
  if (ofEnv === null) return "nao";
  if (!row) return "inserir";
  if (!row.semeadoDoEnv) return "nao";
  return text(row.valor) === ofEnv ? "nao" : "atualizar";
}
