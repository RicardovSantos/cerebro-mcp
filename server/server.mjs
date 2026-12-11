import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import * as z from "zod/v4";
import { normalize, readNote as readNoteFrom, scan as scanFrom } from "./vault.mjs";
import { carregarBm25, carregarGrafo, cosineSimilarity, embedQuery, loadEmbeddings, reconstruirIndice } from "./semantic.mjs";
import { buscarBm25 } from "./bm25.mjs";
import { compactarResultado, expandirPorGrafo, fundirRrf, montarResultado } from "./busca.mjs";
import {
  acrescentarNaNota, adicionarAoMapa, apagarNota, arquivarNota, conectarNotas, criarNota,
  editarNota, editarTrecho, moverNota, renomearNota, travaAutorizacaoAtiva,
} from "./escrita.mjs";
import { saudeDoCerebro, sugerirConexoes } from "./organizacao.mjs";
import { textoContextualizado } from "./contexto.mjs";
import { rerankear } from "./reranker.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// Configuração (tudo por variável de ambiente; veja .env.example).
const VAULT_DIR = path.resolve(process.env.VAULT_DIR || path.join(here, "..", "examples", "vault"));
const PORT = Number(process.env.PORT || 3000);
// Segredo de acesso ao endpoint /mcp. Sem ele o servidor NÃO sobe, a menos que
// MCP_ALLOW_NO_AUTH=1 (só para desenvolvimento local; nesse modo escuta apenas
// em 127.0.0.1).
const MCP_TOKEN = process.env.MCP_TOKEN || "";
const ALLOW_NO_AUTH = process.env.MCP_ALLOW_NO_AUTH === "1";
// Hostname público atrás do proxy (ex.: cerebro.meudominio.com). Opcional.
const PUBLIC_HOST = (process.env.MCP_PUBLIC_HOST || "").trim();
const HOST = process.env.HOST || (MCP_TOKEN ? "0.0.0.0" : "127.0.0.1");
// Como o agente deve se referir a quem manda no vault nas mensagens e instruções.
const DONO = process.env.VAULT_OWNER || "o dono do vault";

const scan = (relativeDir) => scanFrom(VAULT_DIR, relativeDir);
const readNote = (relativePath) => readNoteFrom(VAULT_DIR, relativePath);

function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Só o cabeçalho "Authorization: Bearer <token>" vale. O token na URL foi
// removido de propósito: URLs vão parar em log de proxy e histórico.
function authorized(request) {
  if (!MCP_TOKEN) return ALLOW_NO_AUTH;
  const header = request.headers.get("authorization") || "";
  const bearer = header.match(/^Bearer\s+(.+)$/i)?.[1] || "";
  return safeEqual(bearer, MCP_TOKEN);
}

function validHost(request) {
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").split(":")[0];
  const local = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (!host || local) return true;
  // Modo local sem token: só aceita loopback (protege contra DNS rebinding).
  if (!MCP_TOKEN) return false;
  return PUBLIC_HOST ? host === PUBLIC_HOST : true;
}

async function searchNotes(query, folder, limit) {
  const indice = await carregarBm25();
  const grafo = await carregarGrafo();
  const normalizedFolder = normalize(folder || "");
  const filtrado = normalizedFolder
    ? { ...indice, docs: indice.docs.filter((doc) => normalize(doc.caminho).startsWith(normalizedFolder)) }
    : indice;
  const brutos = buscarBm25(filtrado, query, limit);
  const resultados = [];
  for (const { caminho, score } of brutos) {
    const markdown = await readNote(caminho);
    if (markdown === null) continue;
    resultados.push(montarResultado(caminho, markdown, grafo, { score: Number(score.toFixed(4)) }));
  }
  return resultados;
}

async function searchSemanticRaw(query, folder, limit) {
  const items = await loadEmbeddings();
  if (items.length === 0) return [];
  const normalizedFolder = normalize(folder || "");
  const candidates = normalizedFolder
    ? items.filter((item) => normalize(item.caminho).startsWith(normalizedFolder))
    : items;
  if (candidates.length === 0) return [];
  const queryVector = await embedQuery(query);
  return candidates
    .map((item) => ({ caminho: item.caminho, score: cosineSimilarity(queryVector, item.vetor) }))
    .sort((a, b) => b.score - a.score || a.caminho.localeCompare(b.caminho, "pt-BR"))
    .slice(0, limit);
}

async function searchSemantic(query, folder, limit) {
  const top = await searchSemanticRaw(query, folder, limit);
  const grafo = await carregarGrafo();
  const results = [];
  for (const { caminho, score } of top) {
    const markdown = await readNote(caminho);
    if (markdown === null) continue;
    results.push(montarResultado(caminho, markdown, grafo, { score: Number(score.toFixed(4)) }));
  }
  return results;
}

// O RRF traz um pool maior que o pedido para o reranker ter o que reordenar
// -- rerankear só os já cortados não resgataria nada que o RRF deixou fora
// do topo. 10 candidatos ficou em ~5s de latência medida (cross-encoder sem
// GPU); pool maior escala linearmente o tempo por busca.
const POOL_RERANK = 10;

async function pensar(consulta, pasta, limite, detalhe = "compacto") {
  const poolBusca = Math.max(limite, POOL_RERANK);
  const [semantico, indice, grafo] = await Promise.all([
    searchSemanticRaw(consulta, pasta, poolBusca),
    carregarBm25(),
    carregarGrafo(),
  ]);
  const normalizedFolder = normalize(pasta || "");
  const filtrado = normalizedFolder
    ? { ...indice, docs: indice.docs.filter((doc) => normalize(doc.caminho).startsWith(normalizedFolder)) }
    : indice;
  const lexico = buscarBm25(filtrado, consulta, poolBusca);

  const fundido = fundirRrf([semantico, lexico]).slice(0, poolBusca);

  const candidatos = [];
  for (const { caminho } of fundido) {
    const markdown = await readNote(caminho);
    if (markdown === null) continue;
    candidatos.push({ caminho, markdown, texto: textoContextualizado(caminho, markdown) });
  }

  const rerankeados = (await rerankear(consulta, candidatos)).slice(0, limite);
  const caminhos = rerankeados.map((item) => item.caminho);

  const resultados = rerankeados.map(({ caminho, markdown, score }) =>
    montarResultado(caminho, markdown, grafo, { score: Number(score.toFixed(4)) }));

  const candidatosAdjacentes = [];
  for (const vizinho of expandirPorGrafo(grafo, caminhos, 5)) {
    const markdown = await readNote(vizinho.caminho);
    if (markdown === null) continue;
    candidatosAdjacentes.push({
      ...vizinho,
      markdown,
      texto: textoContextualizado(vizinho.caminho, markdown),
    });
  }

  // Vizinhas do grafo nunca passam pela busca -- sem isto, entravam no
  // resultado sem nenhum sinal de relevancia. Reordena por score (nao
  // filtra: uma nota que contradiz pode usar vocabulario bem diferente da
  // consulta e pontuar baixo mesmo sendo a mais importante) para o score
  // ficar visivel e quem le decidir o peso de cada vizinha.
  const adjacentesRankeados = await rerankear(consulta, candidatosAdjacentes);
  const adjacentes = adjacentesRankeados.map(({ caminho, markdown, via, relacao, score }) =>
    montarResultado(caminho, markdown, grafo, {
      puxado_por: via,
      relacao,
      score: Number(score.toFixed(4)),
    }));

  // O modo compacto corta a resposta depois da busca, não antes: ranking,
  // reranker e vizinhas do grafo são os mesmos nos dois modos, muda só o que
  // volta para o modelo. Uma busca simples no vault real passava de 40 KB, quase
  // tudo em citada_por, conexões repetidas e trecho.
  if (detalhe === "completo") return { detalhe, resultados, adjacentes };
  return {
    detalhe: "compacto",
    resultados: resultados.map((item) => compactarResultado(item)),
    adjacentes: adjacentes.map((item) => compactarResultado(item)),
    dica: "Abra a nota com ler_nota antes de afirmar; use detalhe:\"completo\" para trecho, contexto, alternativas e todas as conexões.",
  };
}

function jsonResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

// A justificativa é exigida pelo tipo, não por convenção: chamada sem ela
// falha na validação do Zod, antes de qualquer acesso a disco.
const justificativaSchema = z.string().min(1).describe("Por que esta escrita está sendo feita, em uma frase. Obrigatória; fica registrada em ops/escritas/ e na mensagem do commit.");
const simularSchema = z.boolean().optional().describe("true = só mostra o que mudaria, sem gravar.");
const confirmadoSchema = z.boolean().optional().describe("Só é preciso em casos protegidos (ops/, Arquivo/, templates/, raiz, texto que parece credencial, pasta nova e, se a trava estiver ligada, campos de autorização humana): true significa que o dono do vault disse sim àquela chamada. Nunca preencha por conta própria.");

const detalheSchema = z.enum(["compacto", "completo"]).optional().describe("compacto (padrão): afirmação, descrição, status e até 3 conexões. completo: tudo, incluindo trecho e todas as conexões");

// Mesmo corte do pensar_no_cerebro para as buscas isoladas: a busca é a
// mesma, só muda o que volta para o modelo.
function noModo(detalhe, resultados) {
  if (detalhe === "completo") return { detalhe: "completo", resultados };
  return { detalhe: "compacto", resultados: resultados.map((item) => compactarResultado(item)) };
}

async function ferramentaDeEscrita(fn, args) {
  try {
    return jsonResult(await fn(VAULT_DIR, args));
  } catch (erro) {
    return { content: [{ type: "text", text: erro.message }], isError: true };
  }
}

// As instruções são o primeiro contato de qualquer agente com o vault: dizem
// onde está cada coisa, onde gravar cada tipo de informação e o que nunca fazer.
// O guia completo mora no vault, em manual/guia-de-uso-do-cerebro-para-agentes.md.
const REGRA_AUTORIZACAO = travaAutorizacaoAtiva
  ? `AUTORIZAÇÃO HUMANA (inegociável): nunca preencha nem presuma autorizado_por, data_autorizacao, versao_autorizada nem status "aprovada". Isso só acontece numa escrita que ${DONO} confirmou na hora (confirmado:true, com autorizacao_via: confirmacao-mcp). Teste não é aprovação; hipótese é hipótese.`
  : `AUTORIZAÇÃO HUMANA: a trava de confirmação do servidor está desligada por ${DONO}. Continua valendo: quem preenche autorizado_por, data_autorizacao ou versao_autorizada precisa informar autorizacao_via (humano-direto ou confirmacao-mcp), status "aprovada" exige os três campos, e VOCÊ nunca preenche nem presume esses campos por conta própria: só com o valor que ${DONO} disser na conversa.`;

const INSTRUCOES = [
  `Segundo cérebro de ${DONO} (vault Markdown ligado por [[wiki-links]]). Na primeira vez da conversa, leia manual/guia-de-uso-do-cerebro-para-agentes.md: ele tem o mapa completo e as rotinas.`,
  "",
  "ONDE ESTÁ CADA COISA (toda pasta tem um Mapa-*.md; comece por ele):",
  "- Projetos/<Projeto>/: uma pasta por projeto, com Mapa-<Projeto>. Projetos/Ideias/: ideias ainda sem projeto, com status.",
  "- Areas/: responsabilidades contínuas, sem data de término.",
  "- Recursos/: conhecimento reutilizável. Recursos/Erros-e-Correcoes/: bugs já resolvidos, por tecnologia.",
  `- Entrada/ (a processar), Arquivo/ (encerrado), self/, ops/, templates/, manual/: não escreva a menos que ${DONO} peça.`,
  "",
  'BUSCAR: use pensar_no_cerebro por padrão (significado + palavra exata + notas vizinhas). As três buscas (pensar_no_cerebro, buscar_no_cerebro, buscar_semantico) devolvem o modo compacto (afirmação, descrição, status e até 3 conexões por nota); peça detalhe:"completo" só quando precisar de trecho, contexto, alternativas ou de todas as conexões. Leia a nota com ler_nota antes de afirmar. Faça uma ou duas buscas e reformule antes de concluir que não existe; se não achar, diga que não há registro; não preencha com suposição.',
  "",
  "ONDE GRAVAR: atualizar um projeto = ler o Mapa do projeto, gravar na nota de estado (ou criar nota datada) e acrescentar ao mapa. Bug resolvido = nota em Recursos/Erros-e-Correcoes com o modelo templates/erro-e-correcao (sintoma, causa, correção, como evitar, onde aconteceu) e entrada no mapa. Ideia nova = nota em Projetos/Ideias com templates/ideia e status. Conhecimento que serve a vários projetos = Recursos. Regra nova que contradiz nota antiga = atualize a nota antiga, não crie duplicata.",
  "",
  'ESCREVER: as ferramentas gravam direto, com uma justificativa curta. simular:true mostra o efeito sem gravar. Prefira editar_trecho / acrescentar_na_nota a reenviar a nota inteira. Use sempre o caminho completo com .md. Título da nota é uma frase que afirma algo; frontmatter com description e contexto; no fim, Relevant Notes (link + " -- " + o porquê) e Topics com o mapa. renomear_nota e mover_nota ajustam os links sozinhas. apagar_nota apaga de verdade; arquivar_nota é o caminho reversível.',
  "",
  "DEPOIS DE SALVAR UMA NOTA NOVA: sugerir_conexoes -> conectar_notas (relação que explica POR QUE se ligam) -> adicionar_ao_mapa. Nota sem ligação nem mapa não é encontrada depois. De tempos em tempos, saude_do_cerebro aponta o que consertar.",
  "",
  `PROTEÇÕES: ops/, Arquivo/, templates/ e notas soltas na raiz, texto que pareça credencial e pasta nova no topo só gravam com confirmado:true, e só depois de ${DONO} dizer sim àquela chamada. Nunca coloque senha, token, chave de API ou número de documento em nota nova; se ${DONO} colar um segredo no chat, avise para trocar.`,
  "",
  REGRA_AUTORIZACAO,
].join("\n");

function buildServer() {
  const server = new McpServer({ name: "Cérebro MCP", version: "2.2.0" }, { instructions: INSTRUCOES });

  server.registerTool("listar_pastas", {
    title: "Listar pastas",
    description: "Lista todas as pastas do Vault do segundo cérebro. Bom para ver a estrutura antes de decidir onde gravar uma nota; cada pasta tem um Mapa-*.md que explica o que ela guarda.",
    inputSchema: z.object({}),
  }, async () => {
    const { folders, notes } = await scan();
    return jsonResult({ total_pastas: folders.length, total_notas: notes.length, pastas: folders.sort() });
  });

  server.registerTool("listar_notas", {
    title: "Listar notas",
    description: "Lista notas Markdown do Vault, opcionalmente dentro de uma pasta.",
    inputSchema: z.object({
      pasta: z.string().optional().describe("Pasta relativa dentro do Vault"),
      limite: z.number().int().min(1).max(200).optional().describe("Máximo de resultados; padrão 50"),
    }),
  }, async ({ pasta, limite }) => {
    const { notes } = await scan();
    const prefix = normalize(pasta || "");
    const filtered = notes.filter((notePath) => !prefix || normalize(notePath).startsWith(prefix));
    return jsonResult({ total: filtered.length, notas: filtered.sort().slice(0, limite || 50) });
  });

  server.registerTool("pensar_no_cerebro", {
    title: "Pensar no cérebro",
    description: "Busca principal do segundo cérebro. Combina significado e palavra exata numa só passada e puxa as notas adjacentes no grafo, que sustentam ou contradizem o resultado. Por padrão devolve o modo compacto: para cada nota, a afirmação, a descrição, o status, até 3 conexões (as que têm relação escrita primeiro) e quantas notas a citam. Com detalhe:\"completo\" devolve também trecho, contexto, alternativas, implicações e todas as conexões e citações. Use esta ferramenta por padrão; buscar_semantico e buscar_no_cerebro só quando precisar de um modo isolado.",
    inputSchema: z.object({
      consulta: z.string().min(1).describe("O que você quer saber, em linguagem natural"),
      pasta: z.string().optional().describe("Restringe a uma pasta"),
      limite: z.number().int().min(1).max(20).optional().describe("Máximo de resultados; padrão 6"),
      detalhe: z.enum(["compacto", "completo"]).optional().describe("compacto (padrão): afirmação, descrição, status e até 3 conexões. completo: tudo, incluindo trecho e todas as conexões"),
    }),
  }, async ({ consulta, pasta, limite, detalhe }) => jsonResult({
    consulta,
    ...(await pensar(consulta, pasta, limite || 6, detalhe || "compacto")),
  }));

  server.registerTool("buscar_no_cerebro", {
    title: "Buscar no cérebro",
    description: "Procura palavras no nome e no conteúdo das notas do segundo cérebro. Por padrão devolve o modo compacto (afirmação, descrição, status e até 3 conexões por nota); detalhe:\"completo\" traz também trecho, contexto e todas as conexões.",
    inputSchema: z.object({
      consulta: z.string().min(1).describe("Texto que deve ser procurado"),
      pasta: z.string().optional().describe("Restringe a busca a uma pasta"),
      limite: z.number().int().min(1).max(50).optional().describe("Máximo de resultados; padrão 10"),
      detalhe: detalheSchema,
    }),
  }, async ({ consulta, pasta, limite, detalhe }) => jsonResult({
    consulta,
    ...noModo(detalhe, await searchNotes(consulta, pasta, limite || 10)),
  }));

  server.registerTool("buscar_semantico", {
    title: "Buscar semanticamente no cérebro",
    description: "Busca notas por significado (embeddings), não só por palavra exata. Útil quando a consulta usa sinônimos ou uma descrição do conceito em vez do termo literal usado na nota. Por padrão devolve o modo compacto; detalhe:\"completo\" traz tudo.",
    inputSchema: z.object({
      consulta: z.string().min(1).describe("Descrição em linguagem natural do que procurar"),
      pasta: z.string().optional().describe("Restringe a busca a uma pasta"),
      limite: z.number().int().min(1).max(50).optional().describe("Máximo de resultados; padrão 10"),
      detalhe: detalheSchema,
    }),
  }, async ({ consulta, pasta, limite, detalhe }) => jsonResult({
    consulta,
    ...noModo(detalhe, await searchSemantic(consulta, pasta, limite || 10)),
  }));

  server.registerTool("ler_nota", {
    title: "Ler nota",
    description: "Lê integralmente uma nota Markdown pelo caminho relativo dentro do Vault.",
    inputSchema: z.object({
      caminho: z.string().min(1).describe("Exemplo: Projetos/Meu Projeto/decisoes.md"),
    }),
  }, async ({ caminho }) => {
    const markdown = await readNote(caminho);
    if (markdown === null) {
      return { content: [{ type: "text", text: `Nota não encontrada: ${caminho}` }], isError: true };
    }
    const grafo = await carregarGrafo();
    const no = grafo[caminho] || {};
    return jsonResult({
      caminho,
      conteudo: markdown,
      citada_por: (no.entrada || []).map(({ origem, relacao }) => ({ nota: origem, relacao })),
    });
  });

  // ----- escrita -----
  const comum = {
    justificativa: justificativaSchema,
    simular: simularSchema,
    confirmado: confirmadoSchema,
  };

  server.registerTool("criar_nota", {
    title: "Criar nota",
    description: "Cria uma nota nova e grava na hora (indexa e vai para o GitHub). Frontmatter com description e contexto é esperado. Para bug resolvido use o modelo templates/erro-e-correcao em Recursos/Erros-e-Correcoes; para ideia, templates/ideia em Projetos/Ideias. Depois de criar, rode sugerir_conexoes e ligue a nota com conectar_notas / adicionar_ao_mapa.",
    inputSchema: z.object({
      caminho: z.string().min(1).describe("Caminho relativo, ex: Projetos/Meu-Projeto/nova nota.md"),
      conteudo: z.string().min(1).describe("Markdown completo, com frontmatter"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(criarNota, args));

  server.registerTool("editar_nota", {
    title: "Editar nota (substituir tudo)",
    description: "Substitui o conteúdo inteiro de uma nota. Para mudanças pequenas prefira editar_trecho ou acrescentar_na_nota (não reenviam a nota inteira).",
    inputSchema: z.object({
      caminho: z.string().min(1),
      conteudo: z.string().min(1).describe("Markdown completo que substitui o atual"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(editarNota, args));

  server.registerTool("editar_trecho", {
    title: "Editar trecho",
    description: "Troca um trecho exato por outro dentro de uma nota, sem reenviar a nota toda. O trecho precisa ser único (ou passe todas:true). Use ler_nota antes para copiar o texto exato.",
    inputSchema: z.object({
      caminho: z.string().min(1),
      de: z.string().min(1).describe("Trecho exato a substituir"),
      para: z.string().describe("Texto novo (vazio apaga o trecho)"),
      todas: z.boolean().optional().describe("Substituir todas as ocorrências"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(editarTrecho, args));

  server.registerTool("acrescentar_na_nota", {
    title: "Acrescentar na nota",
    description: "Adiciona texto ao fim da nota, ou ao fim de uma seção (pelo título, ex: \"## Decisões\"). Bom para registrar algo novo sem tocar no resto.",
    inputSchema: z.object({
      caminho: z.string().min(1),
      texto: z.string().min(1),
      secao: z.string().optional().describe("Título da seção onde inserir; sem ele, vai para o fim da nota"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(acrescentarNaNota, args));

  server.registerTool("renomear_nota", {
    title: "Renomear nota",
    description: "Renomeia a nota e reescreve todos os [[links]] que apontavam para ela (com alias e âncora), de modo que continuem apontando para o mesmo lugar.",
    inputSchema: z.object({
      caminho: z.string().min(1),
      novo_nome: z.string().min(1).describe("Novo nome, sem a extensão .md"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(renomearNota, args));

  server.registerTool("mover_nota", {
    title: "Mover nota",
    description: "Move a nota para outra pasta mantendo o nome, e ajusta os links que dependiam do caminho (inclusive os relativos dentro da própria nota).",
    inputSchema: z.object({
      caminho: z.string().min(1),
      destino: z.string().min(1).describe("Pasta de destino, ex: Projetos/Meu-Projeto"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(moverNota, args));

  server.registerTool("arquivar_nota", {
    title: "Arquivar nota",
    description: "Move a nota para Arquivo/ (sai da busca, mas continua no vault). Para encerrar sem perder.",
    inputSchema: z.object({ caminho: z.string().min(1), ...comum }),
  }, (args) => ferramentaDeEscrita(arquivarNota, args));

  server.registerTool("apagar_nota", {
    title: "Apagar nota de vez",
    description: "Apaga a nota de verdade. Links que apontavam para ela viram texto comum. Fica só no histórico do GitHub (commit anterior). Se a dúvida é \"posso querer de volta?\", use arquivar_nota.",
    inputSchema: z.object({ caminho: z.string().min(1), ...comum }),
  }, (args) => ferramentaDeEscrita(apagarNota, args));

  // ----- conexão e organização -----
  server.registerTool("sugerir_conexoes", {
    title: "Sugerir conexões",
    description: "Para uma nota, lista as notas parecidas (significado + palavras) que ela ainda não liga, e o mapa onde ela deveria estar. Só sugere; quem decide a relação é você, com conectar_notas.",
    inputSchema: z.object({
      caminho: z.string().min(1),
      limite: z.number().int().min(1).max(20).optional().describe("Padrão 8"),
    }),
  }, async ({ caminho, limite }) => {
    try {
      return jsonResult(await sugerirConexoes(VAULT_DIR, caminho, limite || 8));
    } catch (erro) {
      return { content: [{ type: "text", text: erro.message }], isError: true };
    }
  });

  server.registerTool("conectar_notas", {
    title: "Conectar notas",
    description: "Liga duas notas escrevendo `- [[destino]] -- relação` no bloco Relevant Notes da origem. Origem e destino são caminhos completos com .md. A relação precisa explicar POR QUE se ligam (\"relacionado\" é recusado). bidirecional:true grava a volta também (exige relacao_inversa).",
    inputSchema: z.object({
      origem: z.string().min(1).describe("Nota que recebe o link"),
      destino: z.string().min(1).describe("Nota apontada"),
      relacao: z.string().min(1).describe("Por que se ligam, em uma frase"),
      bidirecional: z.boolean().optional(),
      relacao_inversa: z.string().optional().describe("Relação da volta, se bidirecional"),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(conectarNotas, args));

  server.registerTool("adicionar_ao_mapa", {
    title: "Adicionar ao mapa",
    description: "Põe a nota na lista do mapa (MOC) com uma frase de descrição. Mapa e nota são caminhos completos com .md. Uma nota fora de qualquer mapa é difícil de achar.",
    inputSchema: z.object({
      mapa: z.string().min(1).describe("Caminho do mapa"),
      nota: z.string().min(1).describe("Nota a incluir"),
      descricao: z.string().min(1).describe("Frase curta do que a nota afirma"),
      secao: z.string().optional().describe("Seção do mapa; padrão \"## Notas\""),
      ...comum,
    }),
  }, (args) => ferramentaDeEscrita(adicionarAoMapa, args));

  server.registerTool("saude_do_cerebro", {
    title: "Saúde do cérebro",
    description: "Relatório do vault: links quebrados e ambíguos (com palpite do destino), notas órfãs, sem description/contexto, nomes repetidos, Entrada/ parada, mapas grandes. Não altera nada.",
    inputSchema: z.object({}),
  }, async () => jsonResult(await saudeDoCerebro(VAULT_DIR)));

  server.registerTool("reconstruir_indice", {
    title: "Reconstruir índice",
    description: "Refaz o índice de busca e o grafo a partir das notas. embeddings:\"nenhum\" (padrão, segundos: palavras + grafo), \"faltantes\" (vetoriza só quem não tem vetor) ou \"todos\" (tudo de novo; roda em segundo plano, minutos de CPU — consulte o andamento chamando de novo sem parâmetros).",
    inputSchema: z.object({
      embeddings: z.enum(["nenhum", "faltantes", "todos"]).optional(),
    }),
  }, async ({ embeddings }) => jsonResult(await iniciarReconstrucao(embeddings || "nenhum")));

  return server;
}

// Reconstrução com vetores é pesada: roda em segundo plano, uma por vez.
const trabalho = { rodando: false, modo: null, iniciado: null, progresso: null, resultado: null, erro: null };

async function iniciarReconstrucao(modo) {
  if (trabalho.rodando) return { situacao: "em andamento", ...trabalho };
  const rapido = modo === "nenhum";
  const executar = async () => {
    trabalho.rodando = true;
    trabalho.modo = modo;
    trabalho.iniciado = new Date().toISOString();
    trabalho.progresso = null;
    trabalho.erro = null;
    try {
      trabalho.resultado = await reconstruirIndice(VAULT_DIR, {
        embeddings: modo,
        aoProgredir: (p) => { trabalho.progresso = p; },
      });
    } catch (erro) {
      trabalho.erro = erro.message;
      console.error("[cerebro-mcp] reconstrução falhou:", erro);
    } finally {
      trabalho.rodando = false;
    }
  };
  if (rapido) {
    await executar();
    return { situacao: trabalho.erro ? "falhou" : "concluída", ...trabalho };
  }
  executar();
  return { situacao: "iniciada em segundo plano", ...trabalho, rodando: true };
}


const handler = createMcpHandler(buildServer);
const app = new Hono();

// /health é público (serve de healthcheck do orquestrador): devolve só o
// estado. Contagens do vault e do índice exigem o token.
app.get("/health", async (context) => {
  if (!authorized(context.req.raw)) return context.json({ status: "ok" });
  const { folders, notes } = await scan();
  const [bm25, vetores] = await Promise.all([carregarBm25(), loadEmbeddings()]);
  return context.json({
    status: "ok",
    vault: { pastas: folders.length, notas: notes.length },
    indice: { bm25: bm25.n || 0, vetores: vetores.length, reconstruindo: trabalho.rodando },
  });
});

app.get("/", (context) => context.json({
  servico: "Cérebro MCP",
  status: "online",
  endpoint: "/mcp",
  modo: "leitura e escrita direta, com proteções",
}));

app.all("/mcp", async (context) => {
  if (!validHost(context.req.raw)) return context.json({ erro: "Host não permitido" }, 403);
  if (!authorized(context.req.raw)) {
    return context.json({ erro: "Token MCP ausente ou inválido" }, 401, { "WWW-Authenticate": "Bearer" });
  }
  return handler.fetch(context.req.raw);
});

if (!MCP_TOKEN && !ALLOW_NO_AUTH) {
  console.error("[cerebro-mcp] MCP_TOKEN não configurado: recusando subir sem autenticação.");
  console.error("[cerebro-mcp] Gere um com `openssl rand -hex 32`, ou use MCP_ALLOW_NO_AUTH=1 só para testar na sua máquina.");
  process.exit(1);
}

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, () => {
  console.error(`[cerebro-mcp] online em ${HOST}:${PORT}; Vault: ${VAULT_DIR}`);
  if (!MCP_TOKEN) console.error("[cerebro-mcp] MODO LOCAL SEM TOKEN (MCP_ALLOW_NO_AUTH=1): escutando só em loopback.");
  // Índice vazio (volume novo): monta a busca por palavras e o grafo agora e
  // vetoriza o que falta em segundo plano, em vez de deixar a busca muda.
  (async () => {
    const [bm25, { notes }] = await Promise.all([carregarBm25(), scan()]);
    if ((bm25.n || 0) === 0 && notes.length > 0) {
      console.error("[cerebro-mcp] índice vazio; reconstruindo em segundo plano");
      await iniciarReconstrucao("nenhum");
      await iniciarReconstrucao("faltantes");
    }
  })().catch((erro) => console.error("[cerebro-mcp] reconstrução inicial falhou:", erro));
});
