# Deploy automático GitHub → Moto G

O celular fica atrás do roteador, então o GitHub não consegue "empurrar" para ele.
Quem faz o trabalho é o próprio celular: o `updater` (pm2) olha o GitHub a cada
5 minutos. Se tem commit novo: `npm ci` → `npm test` → `npm run build` →
reinicia o `monitor99` e te avisa no WhatsApp. Se falhar, volta para a versão
anterior e avisa também.

```
você: git push ──► GitHub ──► (Actions roda os testes)
                       ▲
                       └── celular: git fetch a cada 5 min ──► testa ──► reinicia
```

Recomendado: **repositório privado** (o prompt tem dados do seu perfil).

## 1. Chave de acesso do celular ao GitHub (só leitura)

No celular (Termux):

```bash
ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N "" -C "moto-g8-deploy"
cat ~/.ssh/github_deploy.pub
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_deploy
  IdentitiesOnly yes
EOF
```

No GitHub: https://github.com/NbMiranda/monitor-99freelas/settings/keys → Add deploy key → Add deploy key → cole a chave
pública, **sem** marcar "Allow write access".

## 2. Trocar a pasta atual pela clonada (mantendo .env e dados)

```bash
cd ~
pm2 stop monitor99
git clone git@github.com:NbMiranda/monitor-99freelas.git monitor-99freelas-git
cp monitor-99freelas/.env monitor-99freelas/seen.json monitor-99freelas-git/
mv monitor-99freelas monitor-99freelas-antigo
mv monitor-99freelas-git monitor-99freelas
cd monitor-99freelas
npm ci && npm test && npm run build
pm2 restart monitor99 --update-env
```

(O pm2 roda `npm start` dentro de `~/monitor-99freelas`, então o caminho continua o mesmo.)

## 3. Ligar o updater

```bash
cd ~/monitor-99freelas
chmod +x deploy/auto-update.sh
pm2 start deploy/auto-update.sh --name updater --interpreter bash
pm2 save
```

Variáveis opcionais (antes do `pm2 start`): `BRANCH=main`, `INTERVALO=300`.

## Ver o que está acontecendo

```bash
pm2 logs updater --lines 50
pm2 logs monitor99 --lines 50
```

## Desfazer

```bash
pm2 delete updater && pm2 save
```
