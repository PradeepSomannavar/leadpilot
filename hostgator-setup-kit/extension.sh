#!/usr/bin/env bash
# Extensões pela linha de comando — a parte chata, sem a parte perigosa.
#
# ─── POR QUE ESTE SCRIPT NÃO INSTALA ────────────────────────────────────────
#
# A decisão do dono (DEC-007, escolha 2) foi: um comando no kit, e ele tem de ser
# CLIENTE da mesma porta que a tela usa, nunca uma segunda porta por fora das
# proteções. Ao construir, medi o que essa porta exige (`lib/extensions/http.ts:41-93`):
#
#   - ser administrador da INSTALAÇÃO (`is_platform_admin`), com escopo `full`;
#   - não estar em sessão de acompanhamento de suporte;
#   - e uma SESSÃO com verificação em duas etapas (`sessionAal() === "aal2"`).
#
# As três se apoiam numa sessão de usuário. Um script no servidor não tem sessão, e
# dar a ele uma teria um custo específico: poder de plataforma atrás de um segredo
# em arquivo no disco, sem a verificação em duas etapas que a tela exige. Isso é
# exatamente a "segunda porta" que a decisão recusou — e quem lesse o registro de
# auditoria depois veria uma instalação atribuída a um administrador que não a fez.
#
# Então o comando faz o que é chato e seguro: descobrir, baixar e conferir o
# catálogo, deixando o arquivo pronto. A instalação continua sendo um clique de
# quem tem autoridade para isso. O trabalho manual que ele tira é o de achar o
# arquivo certo e conferir que ele não mudou no caminho.
#
# Uso:
#   ./extension.sh listar                    # o que existe no catálogo oficial
#   ./extension.sh baixar [destino]          # baixa e confere; imprime o caminho
#   ./extension.sh --ajuda

source "$(dirname "$0")/_common.sh"

ORIGEM_PADRAO="https://extensoes.deskcomm.com.br"
ORIGEM="${EXTENSOES_ORIGEM:-$ORIGEM_PADRAO}"
CATALOGO_URL="${ORIGEM}/catalogo.json"

ajuda() {
  sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

exigir_jq() {
  command -v jq >/dev/null 2>&1 || {
    echo "This command needs 'jq'. Install it with: apt-get install -y jq" >&2
    exit 1
  }
}

baixar_para() {
  local destino="$1"
  # `--fail` so that 404 does not become a file with an error body inside;
  # `--max-time` to avoid hanging the terminal of someone who is on a bad network.
  curl -fsS --max-time 20 --proto '=https' --tlsv1.2 -o "$destino" "$CATALOGO_URL" || {
    echo "I couldn't download the catalog from ${CATALOGO_URL}." >&2
    echo "Check the server's connection, or download it in the browser and use the screen." >&2
    return 1
  }
  catalogo_tem_forma "$destino" || {
    echo "The downloaded file doesn't have the shape of a catalog. Nothing was used." >&2
    rm -f "$destino"
    return 1
  }
}

# Own function on purpose, and not a `jq` embedded in the download: this way the test can
# perform it without a network. While she lived inside `baixar_para`, the test case
# passed for the WRONG reason — `curl` refused the local file protocol before the validation
# ran, and removing the entire validation didn't turn the test red. Measured, not supposed.
catalogo_tem_forma() {
  [[ -f "$1" && -s "$1" ]] || return 1
  jq -e '.format_version == 1 and (.entries | type == "array") and (.origin | type == "string")' \
    "$1" >/dev/null 2>&1
}

comando_listar() {
  exigir_jq
  local tmp
  tmp="$(mktemp)"
  trap 'rm -f "$tmp"' RETURN
  baixar_para "$tmp" || return 1
  echo "Catalog from ${ORIGEM} — revision $(jq -r '.revision' "$tmp")"
  echo
  jq -r '.entries[] | "  \(.publisher)/\(.name)@\(.version)\n      \(.display.title["pt-BR"])\n      \(.display.summary["pt-BR"])\n      abre: \(.permissions | map(sub("navigation.";"")) | join(", "))\n"' "$tmp"
  echo "To install: open Extensions in the CRM, upload the catalog and choose the package."
  echo "Download the file with: $(basename "$0") baixar"
}

comando_baixar() {
  exigir_jq
  local destino="${1:-${PROJECT_DIR:-.}/catalogo-de-extensoes.json}"
  baixar_para "$destino" || return 1
  echo "Catalog saved to: ${destino}"
  echo "Revision $(jq -r '.revision' "$destino") · $(jq -r '.entries | length' "$destino") extension(s)"
  echo
  echo "Now, in the CRM: Extensions › upload this file › choose the package › install."
  echo "Installing is done through the screen on purpose: it asks for two-step verification"
  echo "and records who installed it, which a command on the server couldn't do."
}

case "${1:-}" in
  listar) comando_listar ;;
  baixar) shift; comando_baixar "${1:-}" ;;
  -h|--help|--ajuda|"") ajuda ;;
  *) echo "Comando desconhecido: $1" >&2; ajuda ;;
esac
