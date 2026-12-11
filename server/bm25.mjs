import { normalize } from "./vault.mjs";

const K1 = 1.2;
const B = 0.75;

export function tokenizar(texto) {
  return normalize(texto)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function construirIndiceBm25(entradas) {
  const docs = [];
  const df = new Map();
  let totalTokens = 0;

  for (const { caminho, texto } of entradas) {
    const tokens = tokenizar(texto);
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
    for (const token of tf.keys()) df.set(token, (df.get(token) || 0) + 1);
    docs.push({ caminho, tf, tamanho: tokens.length });
    totalTokens += tokens.length;
  }

  return {
    docs,
    df: Object.fromEntries(df),
    avgdl: docs.length > 0 ? totalTokens / docs.length : 0,
    n: docs.length,
  };
}

// Suavizacao padrao do BM25+/Lucene: mantem o IDF positivo mesmo quando o termo
// aparece em quase todos os documentos.
function idf(n, dfTermo) {
  return Math.log(1 + (n - dfTermo + 0.5) / (dfTermo + 0.5));
}

export function buscarBm25(indice, consulta, limite = 10) {
  const termos = tokenizar(consulta);
  if (termos.length === 0) return [];
  const resultados = [];

  for (const doc of indice.docs) {
    let score = 0;
    for (const termo of termos) {
      const f = doc.tf instanceof Map ? doc.tf.get(termo) : doc.tf[termo];
      if (!f) continue;
      const dfTermo = indice.df[termo] || 0;
      if (dfTermo === 0) continue;
      const norma = 1 - B + B * (doc.tamanho / (indice.avgdl || 1));
      score += idf(indice.n, dfTermo) * ((f * (K1 + 1)) / (f + K1 * norma));
    }
    if (score > 0) resultados.push({ caminho: doc.caminho, score });
  }

  resultados.sort((a, b) => b.score - a.score || a.caminho.localeCompare(b.caminho, "pt-BR"));
  return resultados.slice(0, limite);
}
