
export function ehRecusaDaVisibilidadeDoFunil(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  return error?.code === "42501" && (error.message?.includes('"crm_leads"') ?? false);
}
