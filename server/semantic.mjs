import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { construirGrafoDoDisco } from "./grafo.mjs";
import { indexavel, readNote, scan } from "./vault.mjs";
import { construirIndiceBm25, tokenizar } from "./bm25.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// E5 e treinado para retrieval (nao parafrase) e exige prefixo query:/passage:
// nos textos -- sem isso a qualidade cai bastante. Trocado do MiniLM porque o
// MiniLM nao distinguia "pagamento do portal de clientes" de "financas" em geral.
export const MODEL_NAME = "Xenova/multilingual-e5-small";
export const INDEX_DIR = process.env.INDEX_DIR || path.join(here, "index");
export const EMBEDDINGS_PATH = process.env.EMBEDDINGS_PATH || path.join(INDEX_DIR, "embeddings.json");
export const BM25_PATH = path.join(INDEX_DIR, "bm25.json");
export const GRAFO_PATH = path.join(INDEX_DIR, "grafo.json");

// Modelo treinado para frases; textos maiores que isso pioram a qualidade do
// embedding sem melhorar recuperação — cortamos antes de vetorizar.
export const MAX_EMBED_CHARS = 3000;

// Modo de teste: os modelos reais são baixados do Hugging Face, o que não
// funciona offline nem em CI sem rede. Com CEREBRO_MODELOS_FALSOS=1 o vetor é
// uma "sacola de palavras" determinística -- suficiente para provar que o
// encanamento (indexar, buscar, ligar) funciona, sem medir qualidade semântica.
export const modelosFalsos = () => process.env.CEREBRO_MODELOS_FALSOS === "1";
const DIM_FALSA = 96;

function hashPalavra(palavra) {
  let h = 2166136261;
  for (let i = 0; i < palavra.length; i += 1) {
    h ^= palavra.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function vetorFalso(texto) {
  const vetor = new Array(DIM_FALSA).fill(0);
  for (const palavra of tokenizar(texto)) {
    const h = hashPalavra(palavra);
    vetor[h % DIM_FALSA] += h & 0x100 ? 1 : -1;
  }
  const norma = Math.sqrt(vetor.reduce((soma, x) => soma + x * x, 0)) || 1;
  return vetor.map((x) => x / norma);
}

let embedderPromise = null;

async function getEmbedder() {
  if (!embedderPromise) {
    const { pipeline } = await import("@huggingface/transformers");
    embedderPromise = pipeline("feature-extraction", MODEL_NAME, { dtype: "q8" });
  }
  return embedderPromise;
}

async function embedRaw(text) {
  const trimmed = text.slice(0, MAX_EMBED_CHARS);
  if (modelosFalsos()) return vetorFalso(trimmed);
  const embedder = await getEmbedder();
  const output = await embedder(trimmed, { pooling: "mean", normalize: true });
  return Array.from(output.data);
}

// E5 distingue o papel do texto pelo prefixo: "passage:" para o que vai no
// indice, "query:" para a busca. Misturar os dois degrada a similaridade.
export function embedPassage(text) {
  return embedRaw(`passage: ${text}`);
}

export function embedQuery(text) {
  return embedRaw(`query: ${text}`);
}

// Mantido para compatibilidade — equivale a embedPassage, o uso mais comum
// (indexação). Chamadas de consulta devem usar embedQuery explicitamente.
export const embedText = embedPassage;

// Vetores já normalizados (normalize: true) — o produto escalar equivale à
// similaridade de cosseno, sem precisar dividir pelas magnitudes.
export function cosineSimilarity(a, b) {
  let dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) dot += a[i] * b[i];
  return dot;
}

let cachedEmbeddings = null;
let cachedBm25 = null;
let cachedGrafo = null;

export async function loadEmbeddings() {
  if (cachedEmbeddings) return cachedEmbeddings;
  try {
    const raw = await readFile(EMBEDDINGS_PATH, "utf8");
    cachedEmbeddings = JSON.parse(raw);
  } catch {
    cachedEmbeddings = [];
  }
  return cachedEmbeddings;
}

async function carregarJson(caminho, vazio) {
  try {
    return JSON.parse(await readFile(caminho, "utf8"));
  } catch {
    return vazio;
  }
}

export async function carregarBm25() {
  if (!cachedBm25) cachedBm25 = await carregarJson(BM25_PATH, { docs: [], df: {}, avgdl: 0, n: 0 });
  return cachedBm25;
}

export async function carregarGrafo() {
  if (!cachedGrafo) cachedGrafo = await carregarJson(GRAFO_PATH, {});
  return cachedGrafo;
}

export function invalidarCaches() {
  cachedEmbeddings = null;
  cachedBm25 = null;
  cachedGrafo = null;
}

function serializarBm25(bm25) {
  return {
    ...bm25,
    docs: bm25.docs.map((doc) => ({
      ...doc,
      tf: doc.tf instanceof Map ? Object.fromEntries(doc.tf) : doc.tf,
    })),
  };
}

async function salvarIndices(embeddings, bm25, grafo) {
  await mkdir(path.dirname(EMBEDDINGS_PATH), { recursive: true });
  await mkdir(INDEX_DIR, { recursive: true });
  await Promise.all([
    writeFile(EMBEDDINGS_PATH, JSON.stringify(embeddings), "utf8"),
    writeFile(BM25_PATH, JSON.stringify(serializarBm25(bm25)), "utf8"),
    writeFile(GRAFO_PATH, JSON.stringify(grafo), "utf8"),
  ]);
}

// Recalcula df/avgdl a partir dos docs — barato num corpus desta ordem e mais
// seguro que manter contadores incrementais, que divergem com o tempo.
function recomputarEstatisticas(docs) {
  const df = {};
  let total = 0;
  for (const doc of docs) {
    const chaves = doc.tf instanceof Map ? doc.tf.keys() : Object.keys(doc.tf);
    for (const termo of chaves) df[termo] = (df[termo] || 0) + 1;
    total += doc.tamanho;
  }
  return { docs, df, avgdl: docs.length > 0 ? total / docs.length : 0, n: docs.length };
}

function documentoBm25(caminho, texto) {
  const tokens = tokenizar(texto);
  const tf = {};
  for (const token of tokens) tf[token] = (tf[token] || 0) + 1;
  return { caminho, tf, tamanho: tokens.length };
}

// Atualização incremental e em lote: só as notas que mudaram são relidas e
// vetorizadas (a parte cara), e os três arquivos de índice são gravados uma
// vez no fim. O grafo, ao contrário, é refeito do disco inteiro: é barato e
// elimina de vez o backlink fantasma e o link que passou a existir depois.
export async function atualizarIndice(vaultDir, { atualizar = [], remover = [], embedar = null } = {}) {
  const { textoContextualizado } = await import("./contexto.mjs");
  const [embeddings, bm25] = await Promise.all([loadEmbeddings(), carregarBm25()]);

  const removerSet = new Set(remover);
  const atualizarSet = new Set(atualizar.filter(indexavel));
  const embedarSet = new Set(embedar === null ? [...atualizarSet] : embedar);

  let vetores = embeddings.filter((item) => !removerSet.has(item.caminho));
  let docs = bm25.docs.filter((doc) => !removerSet.has(doc.caminho));

  for (const caminho of atualizarSet) {
    const markdown = await readNote(vaultDir, caminho);
    if (markdown === null) {
      removerSet.add(caminho);
      vetores = vetores.filter((item) => item.caminho !== caminho);
      docs = docs.filter((doc) => doc.caminho !== caminho);
      continue;
    }
    const texto = textoContextualizado(caminho, markdown);
    docs = docs.filter((doc) => doc.caminho !== caminho);
    docs.push(documentoBm25(caminho, texto));
    if (embedarSet.has(caminho)) {
      const vetor = await embedText(texto);
      vetores = vetores.filter((item) => item.caminho !== caminho);
      vetores.push({ caminho, vetor });
    }
  }

  cachedEmbeddings = vetores;
  cachedBm25 = recomputarEstatisticas(docs);
  cachedGrafo = await construirGrafoDoDisco(vaultDir);
  await salvarIndices(cachedEmbeddings, cachedBm25, cachedGrafo);
}

export async function reindexarNota(vaultDir, caminho) {
  if (!indexavel(caminho)) return;
  await atualizarIndice(vaultDir, { atualizar: [caminho] });
}

export async function removerDoIndice(caminho, vaultDir = null) {
  if (vaultDir) return atualizarIndice(vaultDir, { remover: [caminho] });
  // Sem o vault não dá para refazer o grafo: limpa só as arestas que apontavam
  // para a nota, como antes.
  const [embeddings, bm25, grafo] = await Promise.all([loadEmbeddings(), carregarBm25(), carregarGrafo()]);
  cachedEmbeddings = embeddings.filter((item) => item.caminho !== caminho);
  cachedBm25 = recomputarEstatisticas(bm25.docs.filter((doc) => doc.caminho !== caminho));
  delete grafo[caminho];
  for (const no of Object.values(grafo)) {
    no.saida = (no.saida || []).filter((link) => link.caminho !== caminho);
    no.entrada = (no.entrada || []).filter((link) => link.origem !== caminho);
  }
  cachedGrafo = grafo;
  await salvarIndices(cachedEmbeddings, cachedBm25, cachedGrafo);
}

// Reconstrução a partir do disco. O índice vive num volume que sobrevive a
// deploys, então uma mudança na lógica (do grafo, do texto indexado) não chega
// sozinha: esta função é o jeito de aplicá-la sem rebuild de imagem.
//   embeddings: "nenhum"    -> BM25 + grafo (rápido, segundos)
//               "faltantes" -> também vetoriza só o que não tem vetor
//               "todos"     -> vetoriza tudo de novo (minutos de CPU)
export async function reconstruirIndice(vaultDir, { embeddings: modo = "nenhum", aoProgredir = () => {} } = {}) {
  const { textoContextualizado } = await import("./contexto.mjs");
  const { notes } = await scan(vaultDir);
  const alvos = notes.filter(indexavel);

  const textos = [];
  for (const caminho of alvos) {
    const markdown = await readNote(vaultDir, caminho);
    if (markdown === null) continue;
    const texto = textoContextualizado(caminho, markdown);
    if (texto.trim()) textos.push({ caminho, texto });
  }

  const bm25 = construirIndiceBm25(textos);
  const antigos = new Map((await loadEmbeddings()).map((item) => [item.caminho, item.vetor]));
  const vetores = [];
  let vetorizadas = 0;
  for (const [i, { caminho, texto }] of textos.entries()) {
    const existente = antigos.get(caminho);
    if (modo === "todos" || (modo === "faltantes" && !existente)) {
      vetores.push({ caminho, vetor: await embedText(texto) });
      vetorizadas += 1;
      aoProgredir({ feito: i + 1, total: textos.length });
    } else if (existente) {
      vetores.push({ caminho, vetor: existente });
    }
  }

  cachedEmbeddings = vetores;
  cachedBm25 = recomputarEstatisticas(bm25.docs);
  cachedGrafo = await construirGrafoDoDisco(vaultDir);
  await salvarIndices(cachedEmbeddings, cachedBm25, cachedGrafo);

  const arestas = Object.values(cachedGrafo).reduce((soma, no) => soma + no.saida.length, 0);
  return {
    notas_indexadas: textos.length,
    vetores: vetores.length,
    vetorizadas_agora: vetorizadas,
    sem_vetor: textos.length - vetores.length,
    ligacoes_no_grafo: arestas,
  };
}
