import path from "node:path";
import { extrairLinks, parseFrontmatter } from "./vault.mjs";

export const TRECHO_MAX = 900;

// Quantas conexões o modo compacto mostra por nota. Três bastam para o leitor
// saber para onde a nota aponta; o resto fica a um ler_nota de distância.
export const CONEXOES_COMPACTO = 3;

// Reciprocal Rank Fusion: combina por posicao, nao por score bruto -- cosseno
// vive em [0,1] e BM25 e ilimitado, entao somar exigiria calibrar escalas
// incomparaveis a cada mudanca de corpus.
export function fundirRrf(listas, k = 60) {
  const acumulado = new Map();
  for (const lista of listas) {
    lista.forEach((item, indice) => {
      const atual = acumulado.get(item.caminho) || 0;
      acumulado.set(item.caminho, atual + 1 / (k + indice + 1));
    });
  }
  return [...acumulado.entries()]
    .map(([caminho, score]) => ({ caminho, score }))
    .sort((a, b) => b.score - a.score || a.caminho.localeCompare(b.caminho, "pt-BR"));
}

export function expandirPorGrafo(grafo, caminhos, limite = 5) {
  const jaPresentes = new Set(caminhos);
  const vizinhos = [];
  for (const caminho of caminhos) {
    const no = grafo[caminho];
    if (!no) continue;
    for (const { caminho: destino, relacao } of no.saida || []) {
      if (!destino || jaPresentes.has(destino)) continue;
      jaPresentes.add(destino);
      vizinhos.push({ caminho: destino, via: caminho, relacao, direcao: "saida" });
    }
    for (const { origem, relacao } of no.entrada || []) {
      if (!origem || jaPresentes.has(origem)) continue;
      jaPresentes.add(origem);
      vizinhos.push({ caminho: origem, via: caminho, relacao, direcao: "entrada" });
    }
  }
  return vizinhos.slice(0, limite);
}

// Chave para reconhecer o mesmo destino escrito de jeitos diferentes:
// "../Mapa-Projetos", "Projetos/Mapa-Projetos.md" e "mapa-projetos" são a mesma nota.
function chaveDaNota(nota) {
  return path.posix.basename(nota.replace(/\\/g, "/"), ".md").trim().toLocaleLowerCase("pt-BR");
}

// A mesma nota costuma ser ligada duas vezes: uma no corpo, sem relação, e outra
// em "Relevant Notes", com relação. Fica uma só, a que tem relação; a ordem de
// primeira aparição é mantida.
export function deduplicarConexoes(lista) {
  const porChave = new Map();
  for (const item of lista) {
    const chave = chaveDaNota(item.nota || "");
    if (!chave) continue;
    const atual = porChave.get(chave);
    if (!atual) porChave.set(chave, item);
    else if (!atual.relacao && item.relacao) porChave.set(chave, { ...atual, relacao: item.relacao });
  }
  return [...porChave.values()];
}

function ehMapa(nota) {
  const nome = chaveDaNota(nota);
  return nome.startsWith("mapa-") || nome === "início" || nome === "inicio";
}

// Escolhe as conexões que mais dizem sobre a nota: primeiro as que têm relação
// escrita e não são mapa, depois as sem relação, e os mapas por último (quase
// toda nota aponta para o seu mapa, então eles informam pouco).
export function conexoesPrincipais(conexoes, limite = CONEXOES_COMPACTO) {
  const peso = (item) => (ehMapa(item.nota) ? 2 : item.relacao ? 0 : 1);
  return conexoes
    .map((item, indice) => ({ item, indice }))
    .sort((a, b) => peso(a.item) - peso(b.item) || a.indice - b.indice)
    .slice(0, limite)
    .map(({ item }) => item);
}

export function montarResultado(caminho, markdown, grafo = {}, extras = {}) {
  const { campos, corpo } = parseFrontmatter(markdown);
  const h1 = corpo.match(/^#\s+(.+)$/m);
  const semTitulo = corpo.replace(/^#\s+.+$/m, "");
  const conexoes = deduplicarConexoes(
    extrairLinks(corpo).map(({ alvo, relacao }) => ({ nota: alvo, relacao })),
  );
  const no = grafo[caminho] || {};

  return {
    caminho,
    afirmacao: h1 ? h1[1].trim() : path.basename(caminho, ".md"),
    description: campos.description || "",
    contexto: campos.contexto || "",
    alternativas: campos.alternativas || "",
    implicacoes: campos.implicacoes || "",
    tipo: campos.type || campos.tipo || "",
    status: campos.status || "",
    conexoes,
    citada_por: deduplicarConexoes(
      (no.entrada || []).map(({ origem, relacao }) => ({ nota: origem, relacao })),
    ),
    trecho: semTitulo.replace(/\s+/g, " ").trim().slice(0, TRECHO_MAX),
    ...extras,
  };
}

// Versão enxuta de um resultado de montarResultado: o suficiente para decidir
// se a nota responde à pergunta e qual abrir com ler_nota. A description fica
// porque é uma linha e é ela que diz o que a nota afirma quando o título é só
// um nome ("Mapa X", "goals").
export function compactarResultado(resultado, limiteConexoes = CONEXOES_COMPACTO) {
  const principais = conexoesPrincipais(resultado.conexoes || [], limiteConexoes);
  const compacto = {
    caminho: resultado.caminho,
    afirmacao: resultado.afirmacao,
    description: resultado.description,
    status: resultado.status,
    conexoes: principais,
  };
  const restantes = (resultado.conexoes || []).length - principais.length;
  if (restantes > 0) compacto.outras_conexoes = restantes;
  if ((resultado.citada_por || []).length > 0) compacto.citada_por = resultado.citada_por.length;
  for (const campo of ["score", "puxado_por", "relacao"]) {
    if (resultado[campo] !== undefined) compacto[campo] = resultado[campo];
  }
  return compacto;
}
