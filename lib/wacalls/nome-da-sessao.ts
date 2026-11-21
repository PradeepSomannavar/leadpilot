/**
 * O nome com que a organização aparece no WaCalls — e o vínculo que o relay do
 * pareamento usa para reconhecer a própria sessão ANTES de o banco saber o id.
 */
export function nomeDaSessaoDeVoz(organizationId: string): string {
  return `org_${organizationId}`;
}
