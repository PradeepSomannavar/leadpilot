/** Um ponteiro de skill só é listável com `name` e `version_id` preenchidos. */
export function temPonteiroCanonico<T extends { name: string | null; version_id: string | null }>(
  pointer: T,
): pointer is T & { name: string; version_id: string } {
  return Boolean(pointer.name && pointer.version_id);
}
