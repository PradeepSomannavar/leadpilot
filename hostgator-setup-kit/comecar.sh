#!/usr/bin/env bash
#
# DeskcommCRM — the gateway.
#
# Unlike install.sh, this script runs on YOUR computer (macOS,
# Linux or WSL), before there is a server. It answers the only
# question that stops beginners — "o que eu preciso ter antes de
# instalar isso?" — and delivers the right command for each person's case.
#
# Use:
#   bash comecar.sh
#   curl -fsSL https://raw.githubusercontent.com/melgarafael/DeskcommCRM/main/hostgator-setup-kit/comecar.sh | bash
#
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/melgarafael/DeskcommCRM.git}"
# Partnership link with HostGator. Same URL and same README label: a single
# promise, in a single place — two essays of the same offer become two offers.
VPS_URL="https://www.hostgator.com.br/52708-141-3-52.html"
COMUNIDADE_URL="https://lp-comunidade.automatiklabs.com.br"

# ── Appearance ─────────────────────────────── ────────────────────────────────
# Twins of install.sh (which in turn is standalone because it runs before the
# clone). This one runs EVEN earlier — it can reach the network alone,
# without repo and without the brother next to it. If you move one, move the other.
if   [ -n "${NO_COLOR:-}" ];    then COLOR=0
elif [ -n "${FORCE_COLOR:-}" ]; then COLOR=1
elif [ -t 1 ];                  then COLOR=1
else                                 COLOR=0
fi
paint() { local code="$1"; shift; if [ "$COLOR" = 1 ]; then printf '\033[%sm%s\033[0m\n' "$code" "$*"; else printf '%s\n' "$*"; fi; }
c_grn() { paint 32 "$*"; }
c_ylw() { paint 33 "$*"; }
c_dim() { paint 2  "$*"; }
die()   { paint 31 "✖ $*"; exit 1; }

LOGO_COLS=71
banner() {
  local cols linha ch
  cols="$(tput cols 2>/dev/null || echo 80)"
  case "$cols" in ''|*[!0-9]*) cols=80;; esac
  printf '\n'
  if [ "$COLOR" != 1 ] || [ "$cols" -lt $((LOGO_COLS + 2)) ]; then
    paint 1 "  LeadPilot CRM"
  else
    [ -t 1 ] && printf '\033[2J\033[H'
    while IFS= read -r linha; do
      linha="${linha//█/$'\033[32m'█$'\033[0m'}"
      for ch in ═ ╗ ║ ╝ ╚ ╔; do linha="${linha//$ch/$'\033[2m'$ch$'\033[0m'}"; done
      printf '  %s\n' "$linha"
    done <<'LOGO'
██████╗ ███████╗███████╗██╗  ██╗ ██████╗ ██████╗ ███╗   ███╗███╗   ███╗
██╔══██╗██╔════╝██╔════╝██║ ██╔╝██╔════╝██╔═══██╗████╗ ████║████╗ ████║
██║  ██║█████╗  ███████╗█████╔╝ ██║     ██║   ██║██╔████╔██║██╔████╔██║
██║  ██║██╔══╝  ╚════██║██╔═██╗ ██║     ██║   ██║██║╚██╔╝██║██║╚██╔╝██║
██████╔╝███████╗███████║██║  ██╗╚██████╗╚██████╔╝██║ ╚═╝ ██║██║ ╚═╝ ██║
╚═════╝ ╚══════╝╚══════╝╚═╝  ╚═╝ ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝
LOGO
  fi
  printf '\n'
  c_dim "  AI agents that serve customers on WhatsApp, inside your CRM."
  c_dim "  Open source · runs on your server · the data is yours."
}

# ── Keyboard input ─────────────────────────── ───────────────────────────
# This script exists to be called by `curl -fsSL … | bash`, and in this mode the
# process's stdin IS THE PIPE (the text of the script itself), not the keyboard:
# a common `read` would consume the source code as if it were an answer, or
# would see EOF in the first question. Relinking to /dev/tty is what makes the
# menu exist in that path; without any terminal (CI, cron), there is nothing to ask.
TTY_IN=""
if [ -t 0 ]; then TTY_IN="/dev/stdin"
elif [ -r /dev/tty ] && { : < /dev/tty; } 2>/dev/null; then TTY_IN="/dev/tty"
fi

# Returns != 0 when the INPUT IS FINISHED, which is different from "respondeu
# vazio" (Enter, which is the default). Confusing the two tied up the script: fed
# by a pipe that ends before the questions — `curl … | bash` for those who only
# answer the first —, the process did NOT end (measured: ceiling of 20s broken,
# with the menu stopped on the screen and nothing indicating that only a Ctrl-C
# comes out of there). With the distinction, the same case ends in 0 printing both paths.
#
# The exact mechanism was left open: CPU consumption on wait is ~0 (blocking
# profile), but reading the code would suggest re-entering the same branch.
# The two signals disagree and it is not worth closing the issue here — the
# behavior that matters (does not end × ends) is measured in both versions.
perguntar() {  # perguntar <variable> <text> [default]
  local var="$1" texto="$2" padrao="${3:-}" resposta=""
  if [ -z "$TTY_IN" ]; then printf -v "$var" '%s' "$padrao"; return 0; fi
  printf '%s' "$texto"
  if ! read -r resposta < "$TTY_IN"; then printf '\n'; return 1; fi
  printf -v "$var" '%s' "${resposta:-$padrao}"
}

# Opens a URL in the browser — only where there is a browser. In an SSH session (in the case of
# those who are already on the server) there is no such thing: then the link is on the screen
# and that's it, which is better than a command not found error in the middle of the conversation.
tem_navegador() {
  if command -v open >/dev/null 2>&1 && [ "$(uname -s)" = "Darwin" ]; then return 0; fi
  if command -v xdg-open >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then return 0; fi
  return 1
}
abrir() {
  tem_navegador || return 0
  local sim=""
  # EOF here is no reason to open anything: when in doubt, don't act.
  perguntar sim "  Should I open this in your browser now? (Y/n) " "Y" || return 0
  case "$sim" in [Nn]*) return 0;; esac
  if [ "$(uname -s)" = "Darwin" ]; then open "$1" >/dev/null 2>&1 || true
  else xdg-open "$1" >/dev/null 2>&1 || true; fi
  c_grn "  ✓ opened in the browser. Come back here when you're done."
}

# ── What to hire ──────────────────────────── ─────────────────────────────
# The numbers are not guesswork: they come from
# docs/runbooks/waha-hostgator.md, which is the environment where the CRM is actually
# operated. Naming the PLAN is what matters most here — "2 vCPU / 4 GB" still leaves
# the person choosing between six boxes on the website, and choosing the wrong one
# means discovering the problem weeks later, with WhatsApp falling due to lack of memory.
mostrar_requisitos() {
  cat <<REQ

  The CRM and WhatsApp run around the clock. You need:

    • Turing VPS plan or higher — 2 vCPUs and 4 GB of RAM
      The Cartesius plan (1 vCPU / 2 GB) is not enough: WhatsApp uses about
      150 MB per connected number, and the full stack won't fit.
    • 80 GB of disk space
    • Ubuntu 22.04 LTS or 24.04 LTS
    • A São Paulo data center keeps WhatsApp latency low in Brazil

  Where to sign up:

       ${VPS_URL}

REQ
  c_dim "  This is a partner link: signing up through it comes with a discount and helps"
  c_dim "  keep the project going. The CRM is MIT and runs on any server — if you already"
  c_dim "  have one or prefer another provider, it works the same way."
  printf '\n'
}

comando_de_instalacao() {
  cat <<CMD

  Once you're logged in to the server, paste this:

       git clone ${REPO_URL} deskcommcrm
       cd deskcommcrm
       bash hostgator-setup-kit/install.sh

  The installer handles the rest: it installs Docker if needed, creates the
  database, sets up HTTPS for your domain, and starts the CRM. It asks for your
  domain, keys, and initial password, and validates each answer as you go.

CMD
}

# ── Flow ───────────────────────────────── ──────────────────────────────────
banner

if [ -z "$TTY_IN" ]; then
  # Without a keyboard (pure pipe, CI): you can't drive anyone.
  # Deliver both paths at once, rather than choosing one on your own.
  c_ylw "  (No interactive terminal. Here are both options.)"
  mostrar_requisitos
  comando_de_instalacao
  exit 0
fi

while :; do
  cat <<MENU

  Where will your CRM run?

    1) I don't have a server yet
    2) I have a VPS, but I'm on my own computer
    3) I'm already logged in to the server

MENU
  # Enter falls into 1 on purpose: those who already have a server usually access the product
  # through the README with SSH open and go straight to install.sh. Those who arrive HERE — a
  # video, the community, a loose link — are, for the most part, those who don't have it yet.
  if ! perguntar escolha "  Enter 1, 2, or 3 (Enter = 1): " "1"; then
    c_ylw "  (Input ended. Here are both options.)"
    mostrar_requisitos
    comando_de_instalacao
    exit 0
  fi

  case "$escolha" in
    1)
      mostrar_requisitos
      abrir "$VPS_URL"
      c_dim "  When the server is up, run this same command again and"
      c_dim "  choose option 2 — I'll give you the next step."
      ;;
    2)
      cat <<SSH

  Log in to the server from your terminal. Your provider emailed the IP and
  root password when the VPS was ready. HostGator uses SSH port 22022 instead
  of the default port 22, so include \`-p 22022\`:

       ssh -p 22022 root@YOUR_SERVER_IP

SSH
      comando_de_instalacao
      break
      ;;
    3)
      if [ -f "$(dirname "$0")/install.sh" ]; then
        # Explicit confirmation because this is the only branch that CHANGES the
        # machine, and the mistake is easy: whoever cloned the repo on their own
        # notebook to read the code is one key away from installing the entire stack on
        # it. Showing the hostname is what makes the person realize where they really are.
        printf '\n'
        c_ylw "  Warning: this installs the CRM ON THIS machine — $(hostname 2>/dev/null || echo 'this one')."
        c_ylw "  If you're on your personal computer, and not on the server, answer n."
        # EOF here falls into the field of NOT installing: this is the only point in the
        # script that changes the machine, and "não consegui perguntar" never becomes a yes.
        perguntar ok "  Continue? (y/N) " "N" || ok="N"
        case "$ok" in
          [Ss]*|[Yy]|[Yy][Ee][Ss])
            c_grn "  ✓ found the installer right here. Starting."
            printf '\n'
            exec bash "$(dirname "$0")/install.sh"
            ;;
        esac
        c_dim "  Ok, I didn't install anything. Choose 1 or 2 if you need the other path."
        continue
      fi
      c_ylw "  You're on the server, but the project hasn't been downloaded here yet."
      comando_de_instalacao
      break
      ;;
    *)
      c_ylw "  I didn't understand '${escolha}'. Type 1, 2 or 3."
      ;;
  esac
done

cat <<FIM
  ─── If you get stuck ─────────────────────────────────────

  Ask other CRM operators for help and find new release announcements in the community:

       ${COMUNIDADE_URL}

FIM
