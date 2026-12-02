


export const ERRO_SEM_CANAL = "service_channel_not_found";


export function mensagemDoErro(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const { message } = error as { message?: unknown };
    if (typeof message === "string" && message.length > 0) return message;
  }
  return String(error);
}


export function ehSemCanalDeAtendimento(error: unknown): boolean {
  return mensagemDoErro(error) === ERRO_SEM_CANAL;
}
