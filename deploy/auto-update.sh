#!/data/data/com.termux/files/usr/bin/bash
# Deploy automático no celular: a cada INTERVALO segundos olha o GitHub.
# Se tiver commit novo na branch: instala, testa, compila e reinicia o monitor.
# Se algo falhar, volta para a versão anterior e avisa no WhatsApp.
#
# Roda pelo pm2:  pm2 start deploy/auto-update.sh --name updater --interpreter bash
export TZ="${TZ:-America/Sao_Paulo}"  # horário de Brasília mesmo com o fuso do aparelho errado
set -u

APP_DIR="${APP_DIR:-$HOME/monitor-99freelas}"
BRANCH="${BRANCH:-main}"
INTERVALO="${INTERVALO:-300}"
PM2_APP="${PM2_APP:-monitor99}"

cd "$APP_DIR" || exit 1

avisar() {
  echo "$(date '+%F %T') $1"
  # usa o próprio monitor para mandar no seu WhatsApp (se já estiver compilado)
  [ -f dist/send.js ] && echo "$1" | node dist/send.js >/dev/null 2>&1 || true
}

atualizar() {
  git fetch --quiet origin "$BRANCH" || { echo "$(date '+%F %T') sem acesso ao GitHub"; return; }
  local atual novo
  atual=$(git rev-parse HEAD)
  novo=$(git rev-parse "origin/$BRANCH")
  [ "$atual" = "$novo" ] && return

  echo "$(date '+%F %T') atualizando ${atual:0:7} → ${novo:0:7}"
  # .env, seen.json, proposals.json, history.jsonl e session.json estão no .gitignore: não são tocados
  if ! git merge --ff-only --quiet "origin/$BRANCH"; then
    avisar "⚠️ Deploy: o celular tem mudanças locais, não consegui atualizar (git merge --ff-only falhou)."
    return
  fi

  if npm ci --no-audit --no-fund --loglevel=error && npm test && npm run build; then
    pm2 restart "$PM2_APP" --update-env >/dev/null
    avisar "🚀 Deploy ok: ${novo:0:7} — $(git log -1 --format=%s)"
  else
    git reset --hard --quiet "$atual"
    npm ci --no-audit --no-fund --loglevel=error && npm run build
    pm2 restart "$PM2_APP" --update-env >/dev/null
    avisar "❌ Deploy de ${novo:0:7} falhou (teste ou build). Voltei para ${atual:0:7}."
  fi
}

while true; do
  atualizar
  sleep "$INTERVALO"
done
