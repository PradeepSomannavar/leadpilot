#!/usr/bin/env bash
# The header is the --help text below, not a comment: with the README's pipe (`curl ... | bash`;
# help uses `curl ... | bash -s -- --help`), the script arrives on stdin, `$0` is `bash`, and
# no file exists from which to reread a comment — --help previously printed nothing and exited 0.
ajuda() {
  cat <<'AJUDA'
instalar-guias.sh — deixa os guias do assistente (deskcomm-instalar, deskcomm-cliente-novo,
deskcomm-metricas, deskcomm-prompt, deskcomm-contribuir, deskcomm-doutrina e deskcomm-curso) disponíveis
em QUALQUER pasta, não só dentro de um clone do DeskcommCRM.

── Por que existe ────────────────────────────────────────────────────────────

Os guias vivem em `.agents/skills/` (espelho em `.claude/skills/`) e todo CLI de IA os
carrega — mas só com a sessão aberta DENTRO de um clone atualizado. Três pessoas ficavam de
fora: quem ainda não clonou (justamente o leigo que quer instalar), quem trabalha num
clone/branch antigo, e quem opera vários clientes a partir de outra pasta. Medido em
2026-09-15: numa cópia da main o Claude Code lista os sete guias; numa branch atrasada, zero.

── O que faz ─────────────────────────────────────────────────────────────────

1. Mantém uma cópia rasa só de `.agents/skills` em ~/.deskcomm/guias (clone esparso da main,
   atualizado a cada execução — e SÓ nela). Com --fonte DIR, usa o `.agents/skills` de um
   clone seu.
2. Liga cada guia `deskcomm-*` nas pastas GLOBAIS que os CLIs leem — medidas, não supostas:
     ~/.claude/skills       Claude Code (e Cursor e OpenCode, por compatibilidade)
     ~/.agents/skills       Codex, Cursor e OpenCode (padrão aberto Agent Skills)
     ~/.gemini/config/skills  Antigravity
   Por link simbólico: rodar de novo atualiza a cópia e as três pastas enxergam a versão nova
   sem recopiar. Onde o sistema não cria link (Windows sem modo desenvolvedor), copia e marca
   a pasta com `.deskcomm-guia`. Nada se atualiza sem rodar o script de novo — a exceção é
   `--fonte` com link, que segue a árvore viva do clone (é para isso que ele serve).
   Guia que saiu da fonte (renomeado ou removido) sai também das três pastas — e, ao trocar
   de fonte (da cópia para `--fonte` ou o inverso), sai também o que só a fonte anterior tinha.

Nunca sobrescreve uma skill sua com o mesmo nome: se a pasta existe e não foi este script
que a criou, avisa e pula. `--remover` só apaga o que este script criou: ele anota em cada
pasta global, num `.deskcomm-fonte`, de onde saíram as ligações daquela pasta, e por isso não
toca no link que você mesmo fez para o `deskcomm-*` de outro clone.

── Uso ───────────────────────────────────────────────────────────────────────

  curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/scripts/instalar-guias.sh | bash
  curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/scripts/instalar-guias.sh | bash -s -- --remover
  bash scripts/instalar-guias.sh                 # instala ou atualiza (cópia da main)
  bash scripts/instalar-guias.sh --fonte .       # aponta para ESTE clone (quem edita os guias)
  bash scripts/instalar-guias.sh --remover       # desfaz

Depois de instalar, abra uma sessão NOVA do seu CLI: skills são lidas quando a sessão começa.

⚠️ Claude Code: uma skill global com o mesmo nome VENCE a do projeto. Quem edita um guia numa
branch e quer testá-lo deve rodar com `--fonte .` naquele clone (ou `--remover`).
AJUDA
}

set -euo pipefail

REPO_URL="${DESKCOMM_REPO_URL:-https://github.com/melgarafael/DeskcommCRM.git}"
CACHE_PADRAO="$HOME/.deskcomm/guias"
CACHE="${DESKCOMM_GUIAS_HOME:-$CACHE_PADRAO}"
# Absolute, like --fonte: the link keeps the LITERAL path, and a relative one
# (`DESKCOMM_GUIAS_HOME=cache`) was born broken and was still counted as "ligado".
case "$CACHE" in /*) ;; *) CACHE="$PWD/$CACHE" ;; esac
DESTINOS=("$HOME/.claude/skills" "$HOME/.agents/skills" "$HOME/.gemini/config/skills")
MARCA=".deskcomm-guia"
REGISTRO=".deskcomm-fonte"

acao="instalar"; fonte=""
while [ $# -gt 0 ]; do
  case "$1" in
    --remover) acao="remover" ;;
    --fonte) shift; fonte="${1:-}"; [ -n "$fonte" ] || { echo "--fonte precisa de uma pasta" >&2; exit 2; } ;;
    -h|--help) ajuda; exit 0 ;;
    *) echo "opção desconhecida: $1 (use --fonte DIR, --remover ou --help)" >&2; exit 2 ;;
  esac
  shift
done

# A guide installed by this script: link that points to a folder
# `.agents/skills/deskcomm-*`, or marked copy. Everything else belongs to the person and cannot be touched.
#
# With sources, only the link that points to ONE of them counts, and whoever DELETES always
# passes the registry sources: the obsolete scan and `--remover`. Without this tightening, the
# two would also delete the link that the person made by hand to `deskcomm-*` from another
# repository, because in the test I drop any link to a guide responds to "sou seu". Only the link
# that INSTALLS continues in the square — reconnecting a guide of the same name is precisely what
# `--fonte` (and returning from it) does, and there the target is replaced by the new connection, not lost.
eh_nosso() {  # eh_nosso <target> [source...]
  local alvo="$1" destino f; shift
  if [ -L "$alvo" ]; then
    destino="$(readlink "$alvo")"
    if [ $# -gt 0 ]; then
      # Pattern in quotes: LITERAL comparison, not glob — a path with `[` or `*` does not become a rule.
      for f in "$@"; do case "$destino" in "$f/$(basename "$alvo")") return 0 ;; esac; done
      return 1
    fi
    case "$destino" in */.agents/skills/deskcomm-*) return 0 ;; esac
    return 1
  fi
  [ -f "$alvo/$MARCA" ]
}

# The fonts from which this script linked tabs in <dest>, one per line in
# `.deskcomm-fonte`, go to `fontes_registradas`. It is a list, not a single line,
# because an installation registers the new source alongside the previous ones BEFORE
# connecting (see the connect loop). Without registration (installing a version before
# it), the only source this script could have used without anyone telling you is the copy.
ler_fontes() {  # ler_fontes <dest>
  local linha
  fontes_registradas=()
  if [ -f "$1/$REGISTRO" ]; then
    while IFS= read -r linha || [ -n "$linha" ]; do
      [ -z "$linha" ] || fontes_registradas+=("$linha")
    done < "$1/$REGISTRO"
  fi
  [ ${#fontes_registradas[@]} -gt 0 ] || fontes_registradas=("$CACHE/.agents/skills")
}

# The copy is from this script as he marked it when cloning. Without the
# tag, any clone pointed to by DESKCOMM_GUIAS_HOME would go through the
# --force update checkout and lose the uncommitted work of the pointer.
eh_a_copia() {
  [ -d "$CACHE/.git" ] && [ "$(git -C "$CACHE" config --get deskcomm.guias || true)" = true ]
}

# Copy made by a PREVIOUS version of this script: it does not have the mark, so `eh_a_copia`
# denies it and the refusal below would block it from all execution — the guides of those who
# have already installed it would be frozen in the version of the day until a `rm -rf` is at hand.
#
# Adopting it is not an accounting detail: it is starting to do `checkout --force` inside that
# folder. That's why only the folder that THIS script chooses on its own comes into the conversation —
# the default. A folder pointed out by hand by DESKCOMM_GUIAS_HOME belongs to the person who pointed it
# out, and a shallow, clean clone of work AT THAT moment looks exactly like the copy: it was adopted,
# left the person's branch, was marked forever and discarded the uncommitted one in the next execution.
#
# Even in the default, it requires the three signs of the clone that this script does: the remote is the
# product repository, the clone is shallow (`--depth 1`) and nothing has been changed or added by hand.
eh_copia_de_versao_anterior() {
  [ "$CACHE" = "$CACHE_PADRAO" ] || return 1
  [ -d "$CACHE/.git" ] || return 1
  [ "$(git -C "$CACHE" remote get-url origin 2>/dev/null || true)" = "$REPO_URL" ] || return 1
  [ "$(git -C "$CACHE" rev-parse --is-shallow-repository 2>/dev/null || true)" = true ] || return 1
  [ -z "$(git -C "$CACHE" status --porcelain 2>/dev/null)" ]
}

# Undo a clone that has not finished, deleting only what THIS execution created: the entire folder if it
# was created now, or just the contents if it already existed (empty — full folder is rejected beforehand).
descartar_tentativa() {
  if [ "$cache_nasceu" = 1 ]; then rm -rf "$CACHE"
  else find "$CACHE" -mindepth 1 -maxdepth 1 -exec rm -rf {} +; fi
}

if [ "$acao" = "remover" ]; then
  removidos=0
  for dest in "${DESTINOS[@]}"; do
    [ -d "$dest" ] || continue
    # Where did this script call from, which is what `--remover` undoes. Without
    # this record, the test was the wide one — "o alvo parece um guia?" —, and
    # the connection that the PERSON made by hand to the `deskcomm-*` of another
    # clone answers yes: it was deleted, the opposite of what the header promises.
    ler_fontes "$dest"
    for alvo in "$dest"/deskcomm-*; do
      [ -e "$alvo" ] || [ -L "$alvo" ] || continue
      if eh_nosso "$alvo" "${fontes_registradas[@]}"; then rm -rf "$alvo"; removidos=$((removidos + 1)); fi
    done
    rm -f "$dest/$REGISTRO"
  done
  echo "ok: $removidos ligação(ões) removida(s). A cópia em $CACHE ficou (apague à mão se quiser)."
  exit 0
fi

# ── The source of guides ──────────────────────────── ────────────────────────────
if [ -n "$fonte" ]; then
  origem="$(cd "$fonte" && pwd)/.agents/skills"
  [ -d "$origem" ] || { echo "não achei $origem — --fonte deve ser a raiz de um clone do DeskcommCRM" >&2; exit 1; }
  echo "fonte: $origem (seu clone)"
else
  command -v git >/dev/null 2>&1 || { echo "precisa do git instalado" >&2; exit 1; }
  if ! eh_a_copia && eh_copia_de_versao_anterior; then git -C "$CACHE" config deskcomm.guias true; fi
  if eh_a_copia; then
    # The copy is from the script, and the global folders point INSIDE it: an edit made by
    # ~/.claude/skills/deskcomm-*/ would block every subsequent update with the raw git error
    # ("Your local changes would be overwritten") — or, without conflict, it would survive silently.
    sujo="$(git -C "$CACHE" status --porcelain --untracked-files=no)"
    git -C "$CACHE" fetch -q --depth 1 origin main
    git -C "$CACHE" checkout -q --force --detach FETCH_HEAD
    [ -z "$sujo" ] || echo "  aviso: alterações feitas à mão em $CACHE foram descartadas (para editar um guia, use --fonte num clone)"
    # Reapplied at each execution (it is idempotent): a first execution
    # interrupted between the clone and this step left the copy with only the
    # root files, and every subsequent execution left with "nenhum guia", forever.
    if [ "$(git -C "$CACHE" config --get core.sparseCheckout || true)" = true ]; then
      git -C "$CACHE" sparse-checkout set .agents/skills
    fi
  elif { [ -e "$CACHE" ] || [ -L "$CACHE" ]; } && ! { [ -d "$CACHE" ] && [ -z "$(ls -A "$CACHE")" ]; }; then
    echo "$CACHE já existe e não é uma cópia feita por este script — não mexo nela." >&2
    echo "Aponte DESKCOMM_GUIAS_HOME para uma pasta nova (ou vazia). Se quem a criou foi uma versão anterior deste instalador, apague-a: rm -rf \"$CACHE\"" >&2
    exit 1
  else
    cache_nasceu=1; [ -d "$CACHE" ] && cache_nasceu=0
    mkdir -p "$(dirname "$CACHE")"
    if git clone -q --depth 1 --filter=blob:none --sparse "$REPO_URL" "$CACHE" 2>/dev/null; then
      # Checked BEFORE sparse-checkout: if execution dies on it (Ctrl-C), the
      # following recognizes the copy and reapplies it instead of rejecting it.
      git -C "$CACHE" config deskcomm.guias true
      # The sparse clone only brings the files from the root; Without this step there is no guide.
      if ! git -C "$CACHE" sparse-checkout set .agents/skills; then
        descartar_tentativa
        echo "não consegui baixar os guias (a conexão caiu?) — nada ficou pela metade; rode o comando de novo" >&2
        exit 1
      fi
    else
      descartar_tentativa
      git clone -q --depth 1 "$REPO_URL" "$CACHE"   # git antigo, sem --sparse: clone completo
      git -C "$CACHE" config deskcomm.guias true
      git -C "$CACHE" sparse-checkout set .agents/skills 2>/dev/null || true   # it just saves disk space: the guides are already here
    fi
  fi
  origem="$CACHE/.agents/skills"
  echo "fonte: $origem (main @ $(git -C "$CACHE" rev-parse --short HEAD))"
fi

guias=()
for d in "$origem"/deskcomm-*; do [ -f "$d/SKILL.md" ] && guias+=("$(basename "$d")"); done
if [ ${#guias[@]} -eq 0 ]; then
  echo "nenhum guia deskcomm-* em $origem" >&2
  if [ -z "$fonte" ]; then
    echo "Se a cópia ficou pela metade, apague-a e rode o comando de novo: rm -rf \"$CACHE\"" >&2
  fi
  exit 1
fi

# ── Link in each global folder ─────────────────────── ────────────────────────
ligados=0; pulados=0; copiados=0; obsoletos=0
for dest in "${DESTINOS[@]}"; do
  mkdir -p "$dest"
  ler_fontes "$dest"
  # The new source enters the registry BEFORE the first link: a run stopped in
  # the middle leaves links to it, and a record that still only named the
  # previous source would take them out of range of `--remover` and the next scan.
  printf '%s\n' "${fontes_registradas[@]}" "$origem" > "$dest/$REGISTRO"
  # Guide that this script installed and that left the source (renamed or removed in main) also leaves —
  # otherwise the link will be broken, or, in copy mode, the abandoned version will be loaded alongside
  # the new one. "Da fonte" is from ANY registered source, not just the one now: when switching from the
  # copy to `--fonte` (or the other way around), the guide that only the previous source had remained
  # linked to it, and the rewritten record at the end of this lap also took it out of the reach of `--remover`.
  for alvo in "$dest"/deskcomm-*; do
    [ -e "$alvo" ] || [ -L "$alvo" ] || continue
    eh_nosso "$alvo" "${fontes_registradas[@]}" "$origem" || continue
    case " ${guias[*]} " in
      *" $(basename "$alvo") "*) ;;
      *) rm -rf "$alvo"; obsoletos=$((obsoletos + 1)) ;;
    esac
  done
  for g in "${guias[@]}"; do
    alvo="$dest/$g"
    if [ -e "$alvo" ] || [ -L "$alvo" ]; then
      if eh_nosso "$alvo"; then rm -rf "$alvo"
      else echo "  pulei $alvo — já existe uma skill sua com esse nome"; pulados=$((pulados + 1)); continue; fi
    fi
    if ln -s "$origem/$g" "$alvo" 2>/dev/null && [ -L "$alvo" ]; then
      ligados=$((ligados + 1))
    else
      rm -rf "$alvo"; cp -R "$origem/$g" "$alvo"; : > "$alvo/$MARCA"; copiados=$((copiados + 1))
    fi
  done
  # Where did these connections come from? A link does not carry a mark inside like the copy does,
  # and it is this record that allows `--remover` to delete ONLY what this script linked. The
  # previous sources can now leave it: what was theirs has been reconnected to this source or swept up.
  printf '%s\n' "$origem" > "$dest/$REGISTRO"
done

echo "ok: ${#guias[@]} guias em ${#DESTINOS[@]} pastas — $ligados ligados, $copiados copiados, $pulados pulados"
printf '  %s\n' "${guias[@]}"
[ "$obsoletos" = 0 ] || echo "  (removi $obsoletos instalação(ões) de guia que saiu da fonte)"
echo "Abra uma sessão NOVA do seu assistente e peça o assunto em português (ex.: \"quero instalar o CRM na minha VPS\") — o guia certo carrega sozinho em qualquer um deles."
echo "Para chamar pelo nome: /deskcomm-instalar no Claude Code, no Cursor e no Antigravity; \$deskcomm-instalar no Codex; no OpenCode, peça pelo nome (\"use o guia deskcomm-instalar\")."
if [ -z "$fonte" ] || [ "$copiados" -gt 0 ]; then
  echo "Os guias NÃO se atualizam sozinhos: rode este comando de novo para trazer a versão nova."
fi
echo "No Claude Code, um guia instalado aqui vale mais que o de um clone aberto: quem edita guias roda com --fonte no clone, ou --remover."
exit 0
