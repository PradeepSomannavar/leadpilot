/**
 * Uma cópia de playbook está atrás do catálogo quando a versão de plataforma de
 * onde ela foi copiada (`forked_from_version_id`) não é mais a que o ponteiro de …
 */
export function temVersaoNovaNoCatalogo(
  forkedFrom: string | null | undefined,
  versaoAtualDaPlataforma: string | undefined,
): boolean {
  return Boolean(forkedFrom && versaoAtualDaPlataforma && forkedFrom !== versaoAtualDaPlataforma);
}
