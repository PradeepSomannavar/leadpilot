/** O texto de reserva de uma variável: `{{primeiro_nome|"aluno"}}`. */
export const RESERVA_DA_VARIAVEL =
  String.raw`(?:\|\s*["“]\s*([^"“”{}\s](?:[^"“”{}]{0,98}[^"“”{}\s])?)\s*["”]\s*)?`;
