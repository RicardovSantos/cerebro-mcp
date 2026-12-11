// Reranking: uma segunda passada sobre os candidatos que o RRF (semantico +
// BM25) ja trouxe. O RRF combina por posicao em duas listas pre-computadas;
// o reranker le o par (consulta, texto da nota) diretamente e da uma nota de
// relevancia mais precisa -- mais lento por chamada, mas so roda sobre um
// punhado de candidatos, nunca sobre o vault inteiro.
import { tokenizar } from "./bm25.mjs";

const MODEL_ID = "jinaai/jina-reranker-v2-base-multilingual";

// Modo de teste (ver semantic.mjs): sem rede não há como baixar o modelo.
// A nota vira a fração dos termos da consulta que aparecem no texto.
function pontuarFalso(consulta, texto) {
  const termos = [...new Set(tokenizar(consulta))];
  if (termos.length === 0) return 0;
  const doTexto = new Set(tokenizar(texto));
  return termos.filter((t) => doTexto.has(t)).length / termos.length;
}

// O cross-encoder processa consulta+documento inteiro por par -- custo cresce
// com o tamanho do texto (~4s a 2000 chars, ~0.5s a 300 chars, medido). 300
// chars cobre titulo + description + contexto, o sinal mais denso da nota;
// truncar mais que isso tem retorno decrescente porque ha custo fixo de
// tokenizacao mesmo em texto curto.
const MAX_RERANK_CHARS = 300;

let rerankerPromise = null;

async function getReranker() {
  if (!rerankerPromise) {
    rerankerPromise = (async () => {
      const { AutoTokenizer, XLMRobertaModel } = await import("@huggingface/transformers");
      const [tokenizer, model] = await Promise.all([
        AutoTokenizer.from_pretrained(MODEL_ID),
        XLMRobertaModel.from_pretrained(MODEL_ID, { dtype: "q8" }),
      ]);
      return { tokenizer, model };
    })();
  }
  return rerankerPromise;
}

function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}

async function pontuarPar(tokenizer, model, consulta, texto) {
  const inputs = tokenizer([consulta], {
    text_pair: [texto.slice(0, MAX_RERANK_CHARS)],
    padding: true,
    truncation: true,
  });
  const output = await model(inputs);
  return sigmoid(output.logits.data[0]);
}

// Reordena candidatos por relevancia ao par (consulta, texto). Nunca lanca:
// se o modelo falhar ao carregar ou pontuar, devolve os candidatos na ordem
// original com score 0 -- a busca cai para a ordem do RRF, nunca quebra.
export async function rerankear(consulta, candidatos) {
  if (candidatos.length === 0) return [];

  if (process.env.CEREBRO_MODELOS_FALSOS === "1") {
    return candidatos
      .map((c) => ({ ...c, score: pontuarFalso(consulta, c.texto) }))
      .sort((a, b) => b.score - a.score || a.caminho.localeCompare(b.caminho, "pt-BR"));
  }

  let tokenizer;
  let model;
  try {
    ({ tokenizer, model } = await getReranker());
  } catch (erro) {
    console.error("[reranker] falha ao carregar modelo, usando ordem original:", erro.message);
    return candidatos.map((c) => ({ ...c, score: 0 }));
  }

  const pontuados = [];
  for (const candidato of candidatos) {
    try {
      const score = await pontuarPar(tokenizer, model, consulta, candidato.texto);
      pontuados.push({ ...candidato, score });
    } catch (erro) {
      console.error(`[reranker] falha ao pontuar ${candidato.caminho}, mantendo score 0:`, erro.message);
      pontuados.push({ ...candidato, score: 0 });
    }
  }

  return pontuados.sort((a, b) => b.score - a.score || a.caminho.localeCompare(b.caminho, "pt-BR"));
}
