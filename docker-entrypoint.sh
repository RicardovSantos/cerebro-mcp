#!/bin/sh
# Semeia o volume do vault com o vault de exemplo na primeira subida.
# A semente mora em /app/seed (e não em /app/vault) de propósito: o volume
# montado em /app/vault cobriria qualquer coisa que a imagem tivesse copiado ali.
set -e
VAULT="${VAULT_DIR:-/app/vault}"
mkdir -p "$VAULT"
if [ -z "$(ls -A "$VAULT" 2>/dev/null)" ]; then
  echo "[entrypoint] vault vazio: copiando o vault de exemplo"
  cp -R /app/seed/. "$VAULT"/
fi
exec "$@"
