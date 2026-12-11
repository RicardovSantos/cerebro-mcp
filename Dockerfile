FROM node:22-slim

ENV NODE_ENV=production \
    PORT=3000 \
    VAULT_DIR=/app/vault \
    INDEX_DIR=/app/index \
    ONNXRUNTIME_NODE_INSTALL_CUDA=skip

# onnxruntime-node (usado pelo @huggingface/transformers para embeddings e
# reranking locais) só tem binário pré-compilado confiável para glibc: por isso
# node:22-slim (Debian) e não alpine. ONNXRUNTIME_NODE_INSTALL_CUDA=skip evita
# baixar o binário de GPU em servidores sem GPU.
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev

# Os modelos (~400 MB) entram ANTES do código: mexer em server.mjs não refaz o
# download, só esta camada, que muda raramente.
RUN node -e "import('@huggingface/transformers').then(async ({pipeline, AutoTokenizer, XLMRobertaModel}) => { \
  await pipeline('feature-extraction', 'Xenova/multilingual-e5-small', { dtype: 'q8' }); \
  const id = 'jinaai/jina-reranker-v2-base-multilingual'; \
  await AutoTokenizer.from_pretrained(id); \
  await XLMRobertaModel.from_pretrained(id, { dtype: 'q8' }); \
  console.log('[docker-build] modelos pré-baixados'); \
})"

COPY server ./
COPY examples/vault /app/seed
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Roda sem root. Os diretórios existem (e são do usuário node) antes de virarem
# volumes, para o volume nascer com a permissão certa.
RUN mkdir -p /app/vault /app/index && chown -R node:node /app
USER node
VOLUME ["/app/vault", "/app/index"]
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "server.mjs"]
