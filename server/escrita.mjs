import { access, mkdir, readFile, rename, rm, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { analisarVault } from "./grafo.mjs";
import { atualizarIndice } from "./semantic.mjs";
import { criarResolvedor, linkPara, reescreverLinks } from "./links.mjs";
import { sincronizar } from "./sync.mjs";
import { emZonaProtegida, parseFrontmatter, primeiroSegmento, scan } from "./vault.mjs";

// ---------------------------------------------------------------------------
// Como a escrita funciona
//
// Escrever é DIRETO: a ferramenta grava, registra, atualiza o índice e manda
// um commit para o GitHub. Quem quer só ver o efeito passa simular:true (ou
// confirmado:false) e recebe a prévia.
//
// Três situações ainda exigem confirmado:true explícito -- sem ele, o servidor
// devolve a prévia e não grava nada:
//   1. campos de autorização humana (autorizado_por etc.) -- o
//      confirmado:true da chamada é o registro de que o dono do vault disse
//      sim ali. Esta trava pode ser desligada pelo dono com a variável de
//      ambiente TRAVA_AUTORIZACAO=desligada; a checagem de autorizacao_via e a
//      regra do status "aprovada" continuam valendo nos dois casos;
//   2. zonas protegidas: ops/, Arquivo/, templates/ e notas soltas na raiz;
//   3. texto que parece credencial, ou pasta de primeiro nível nova.
// ---------------------------------------------------------------------------

const CAMPOS_AUTORIZACAO = ["autorizado_por", "data_autorizacao", "versao_autorizada"];
const AUTORIZACAO_VIA_VALIDOS = ["humano-direto", "confirmacao-mcp"];
const PASTA_REGISTRO = path.posix.join("ops", "escritas");
const ARQUIVO_PENDENTES = path.join("ops", "sync-pendentes.json");

// Liga por padrão. Só "desligada" tira a exigência de confirmado:true nos
// campos de autorização humana (TRAVA_AUTORIZACAO_ROBO é o nome antigo).
export const travaAutorizacaoAtiva = (process.env.TRAVA_AUTORIZACAO || process.env.TRAVA_AUTORIZACAO_ROBO || "ligada").trim().toLowerCase() !== "desligada";

const RE_CREDENCIAL = /(api[_-]?key|senha|password|secret|token|access[_-]?key|client[_-]?secret)\s*[:=]\s*["']?[A-Za-z0-9_-]{8,}/gi;

function limparRel(rel) {
  return rel.replace(/\\/g, "/").replace(/^\/+/, "");
}

function absoluto(vault, rel) {
  const limpo = limparRel(rel);
  const alvo = path.resolve(vault, limpo);
  if (!alvo.startsWith(`${path.resolve(vault)}${path.sep}`)) {
    throw new Error(`Caminho fora do vault: ${rel}`);
  }
  if (!alvo.toLowerCase().endsWith(".md")) throw new Error(`Só notas .md: ${rel}`);
  return alvo;
}

const existe = (caminho) => access(caminho).then(() => true, () => false);
const semExt = (valor) => valor.replace(/\.md$/i, "");

// Uma escrita por vez: duas chamadas paralelas não podem se atropelar no
// índice nem na referência do GitHub.
let fila = Promise.resolve();
function serializar(fn) {
  const execucao = fila.then(fn, fn);
  fila = execucao.catch(() => {});
  return execucao;
}

function dataDeHoje() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
}

// ---------------------------------------------------------------------------
// Guardrails
// ---------------------------------------------------------------------------

// Devolve os motivos que exigem confirmação explícita; lança erro nas
// combinações inválidas (que nem com confirmação passam).
export function verificarGuardrails(conteudo, anterior = null) {
  const { campos } = parseFrontmatter(conteudo);
  const antes = anterior ? parseFrontmatter(anterior).campos : {};
  const motivos = [];

  const algumCampoAutorizacao = CAMPOS_AUTORIZACAO.some((campo) => campos[campo]);
  if (algumCampoAutorizacao) {
    if (!campos.autorizacao_via) {
      throw new Error(
        `Campo de autorização preenchido sem "autorizacao_via". Preencha autorizacao_via (${AUTORIZACAO_VIA_VALIDOS.join(" ou ")}) para registrar a procedência da autorização.`,
      );
    }
    if (!AUTORIZACAO_VIA_VALIDOS.includes(campos.autorizacao_via)) {
      throw new Error(
        `autorizacao_via inválido: "${campos.autorizacao_via}". Use ${AUTORIZACAO_VIA_VALIDOS.join(" ou ")}.`,
      );
    }
  }

  if (campos.type === "estrategia" && campos.status === "aprovada") {
    const faltando = CAMPOS_AUTORIZACAO.filter((campo) => !campos[campo]);
    if (faltando.length > 0) {
      throw new Error(
        `status "aprovada" exige ${CAMPOS_AUTORIZACAO.join(", ")} preenchidos (faltando: ${faltando.join(", ")}).`,
      );
    }
  }

  // Trava de autorização humana: qualquer mudança nesses campos só vale com o
  // confirmado:true da própria chamada. Nunca por padrão, nunca por inferência.
  // O dono pode desligar esta exigência (TRAVA_AUTORIZACAO=desligada).
  const mudouAutorizacao = [...CAMPOS_AUTORIZACAO, "autorizacao_via"].some(
    (campo) => String(campos[campo] || "") !== String(antes[campo] || ""),
  );
  const aprovando = campos.type === "estrategia" && campos.status === "aprovada" && antes.status !== "aprovada";
  if (travaAutorizacaoAtiva && (mudouAutorizacao || aprovando)) {
    motivos.push("mexe nos campos de autorização humana (só com confirmado:true do dono do vault nesta chamada)");
  }
  return { motivos };
}

function credenciaisNovas(novo, antigo = "") {
  const achar = (texto) => new Set(texto.match(RE_CREDENCIAL) || []);
  const jaTinha = achar(antigo);
  return [...achar(novo)].filter((trecho) => !jaTinha.has(trecho));
}

function motivosDoConteudo(caminho, novo, antigo, { criando = false, vault = null, pastaNova = false } = {}) {
  const motivos = [];
  if (emZonaProtegida(caminho)) motivos.push(`${primeiroSegmento(caminho)}/ é zona protegida (ops/, Arquivo/, templates/ e raiz)`);
  if (pastaNova) motivos.push("cria uma pasta de primeiro nível nova (peça autorização ao dono do vault)");
  if (credenciaisNovas(novo, antigo).length > 0) motivos.push("o texto parece conter credencial (senha, token, chave)");
  motivos.push(...verificarGuardrails(novo, criando ? null : antigo).motivos);
  return motivos;
}

function diffSimples(antes, depois) {
  const linhasAntes = antes.split("\n");
  const linhasDepois = depois.split("\n");
  const cortar = (linha) => (linha.length > 160 ? `${linha.slice(0, 157)}...` : linha);
  const saiu = linhasAntes.filter((linha) => linha.trim() && !linhasDepois.includes(linha));
  const entrou = linhasDepois.filter((linha) => linha.trim() && !linhasAntes.includes(linha));
  const extra = (lista) => (lista.length > 8 ? [`  ... (+${lista.length - 8} linhas)`] : []);
  return [
    ...saiu.slice(0, 8).map((linha) => `  - ${cortar(linha)}`),
    ...extra(saiu),
    ...entrou.slice(0, 8).map((linha) => `  + ${cortar(linha)}`),
    ...extra(entrou),
  ].join("\n") || "  (sem mudança de linha)";
}

// ---------------------------------------------------------------------------
// Registro de escritas: um arquivo por dia (ops/escritas/AAAA-MM-DD.md), para
// o GitHub receber só o que mudou hoje em vez do histórico inteiro.
// ---------------------------------------------------------------------------

async function registrar(vault, { ferramenta, caminho, justificativa, diff }) {
  const rel = path.posix.join(PASTA_REGISTRO, `${dataDeHoje()}.md`);
  const arquivo = path.join(vault, rel);
  await mkdir(path.dirname(arquivo), { recursive: true });
  const novo = !(await existe(arquivo));
  const entrada = [
    novo ? `# Escritas de ${dataDeHoje()}\n` : "",
    `## ${new Date().toISOString()} — ${ferramenta}`,
    `- **Arquivo:** ${caminho}`,
    `- **Justificativa:** ${justificativa}`,
    `- **Diff:**`,
    diff,
    ``,
  ].join("\n");
  await appendFile(arquivo, `${entrada}\n`, "utf8");
  return rel;
}

// ---------------------------------------------------------------------------
// Sincronização com o GitHub: um commit por operação. Se falhar, os caminhos
// ficam pendentes e entram no próximo commit com o conteúdo atual.
// ---------------------------------------------------------------------------

async function lerPendentes(vault) {
  try {
    const dados = JSON.parse(await readFile(path.join(vault, ARQUIVO_PENDENTES), "utf8"));
    return Array.isArray(dados) ? dados.filter((c) => typeof c === "string") : [];
  } catch {
    return [];
  }
}

async function gravarPendentes(vault, lista) {
  const arquivo = path.join(vault, ARQUIVO_PENDENTES);
  if (lista.length === 0) {
    await rm(arquivo, { force: true });
    return;
  }
  await mkdir(path.dirname(arquivo), { recursive: true });
  await writeFile(arquivo, JSON.stringify([...new Set(lista)], null, 2), "utf8");
}

// Lê do disco o que acabou de ser escrito, para o commit refletir exatamente
// o estado final do vault. Arquivo que sumiu vira remoção.
async function montarMudancas(vault, caminhos, removidos = new Set()) {
  const mudancas = [];
  for (const caminho of new Set(caminhos)) {
    if (removidos.has(caminho)) {
      mudancas.push({ caminho, remover: true });
      continue;
    }
    try {
      mudancas.push({ caminho, conteudo: await readFile(path.join(vault, caminho), "utf8") });
    } catch {
      mudancas.push({ caminho, remover: true });
    }
  }
  return mudancas;
}

// ---------------------------------------------------------------------------
// Execução comum a todas as ferramentas
// ---------------------------------------------------------------------------

async function executar(vault, op) {
  const { ferramenta, caminho, justificativa, confirmado, simular } = op;
  if (!justificativa || !justificativa.trim()) {
    throw new Error("justificativa é obrigatória e não pode ser vazia");
  }
  const avisosPrevios = op.avisos || [];
  const base = { ferramenta, caminho, justificativa };

  if (simular === true || confirmado === false) {
    return { aplicado: false, ...base, preview: op.diff, ...(avisosPrevios.length ? { avisos: avisosPrevios } : {}) };
  }
  const motivos = (op.exigeExplicito || []).filter(Boolean);
  if (motivos.length > 0 && confirmado !== true) {
    return {
      aplicado: false,
      ...base,
      preview: op.diff,
      exige_confirmacao_explicita: motivos,
      aviso: "Nada foi gravado. Mostre isto ao dono do vault e repita a chamada com confirmado:true depois do OK dele.",
      ...(avisosPrevios.length ? { avisos: avisosPrevios } : {}),
    };
  }

  await op.aplicar();
  let registro;
  try {
    registro = await registrar(vault, { ferramenta, caminho, justificativa, diff: op.diff });
  } catch (erro) {
    await op.reverter();
    throw new Error(`Registro de escritas falhou; escrita revertida: ${erro.message}`);
  }

  const avisos = [...avisosPrevios];
  if (op.indice) {
    try {
      await atualizarIndice(vault, op.indice);
    } catch (erro) {
      avisos.push(`A nota foi salva, mas o índice de busca não atualizou (${erro.message}). Rode reconstruir_indice.`);
    }
  }
  if (op.depois) {
    try {
      avisos.push(...(await op.depois()));
    } catch {
      // aviso é cortesia; nunca derruba uma escrita já feita
    }
  }

  const pendentes = await lerPendentes(vault);
  const removidos = new Set(op.removidos || []);
  const caminhos = [...(op.arquivos || []), registro, ...pendentes];
  const sync = await sincronizar({
    ferramenta,
    caminho,
    justificativa,
    mudancas: await montarMudancas(vault, caminhos, removidos),
  });
  if (sync.sincronizado) {
    if (pendentes.length) await gravarPendentes(vault, []);
  } else {
    await gravarPendentes(vault, [...pendentes, ...(op.arquivos || []), registro]);
    avisos.push("GitHub não recebeu esta escrita agora; ela fica pendente e vai no próximo commit.");
  }

  return { aplicado: true, ...base, ...sync, ...(avisos.length ? { avisos } : {}) };
}

// ---------------------------------------------------------------------------
// Avisos úteis depois de gravar uma nota
// ---------------------------------------------------------------------------

async function avisosDaNota(vault, caminho) {
  const avisos = [];
  const markdown = await readFile(path.join(vault, caminho), "utf8").catch(() => null);
  if (markdown === null) return avisos;
  const { campos, corpo } = parseFrontmatter(markdown);
  const { notes } = await scan(vault);
  const resolver = criarResolvedor(notes);
  const naPastaDeTrabalho = ["Projetos", "Areas", "Recursos"].includes(primeiroSegmento(caminho));

  if (naPastaDeTrabalho) {
    if (!campos.description) avisos.push("Falta o campo description no frontmatter (o que a nota afirma).");
    if (!campos.contexto && campos.type !== "moc") avisos.push("Falta o campo contexto (por que importa e a que decisão se liga).");
  }
  const { extrairLinks } = await import("./vault.mjs");
  const links = extrairLinks(markdown);
  const quebrados = [];
  for (const { alvo } of links) {
    const r = resolver(alvo, caminho);
    if (!r.caminho) quebrados.push(r.motivo === "ambiguo" ? `${alvo} (nome repetido)` : alvo);
  }
  if (quebrados.length) avisos.push(`Links que não apontam para nenhuma nota: ${[...new Set(quebrados)].join(", ")}.`);
  if (naPastaDeTrabalho && campos.type !== "moc" && links.length === 0 && corpo.trim().length > 0) {
    avisos.push("Nota sem nenhum link: rode sugerir_conexoes e ligue ao que fizer sentido.");
  }
  const nome = path.posix.basename(semExt(caminho));
  if (resolver.nomeRepetido(nome)) {
    avisos.push(`Há outra nota chamada "${nome}": links só pelo nome ficam ambíguos. Prefira um nome único.`);
  }
  return avisos;
}

// ---------------------------------------------------------------------------
// Gravar conteúdo (criar / editar e tudo que gera um texto novo)
// ---------------------------------------------------------------------------

async function gravarConteudo(vault, { ferramenta, caminho, conteudo, justificativa, confirmado, simular, criar = false }) {
  const alvo = absoluto(vault, caminho);
  const jaExiste = await existe(alvo);
  if (criar && jaExiste) throw new Error(`Nota já existe: ${caminho}. Use editar_nota.`);
  if (!criar && !jaExiste) throw new Error(`Nota não encontrada: ${caminho}`);
  const antes = jaExiste ? await readFile(alvo, "utf8") : "";
  if (!criar && antes === conteudo) {
    return { aplicado: false, ferramenta, caminho, justificativa, preview: "  (sem mudança de linha)", aviso: "O conteúdo é idêntico ao atual; nada a gravar." };
  }

  let pastaNova = false;
  if (criar) {
    const topo = primeiroSegmento(caminho);
    pastaNova = Boolean(path.posix.dirname(limparRel(caminho)) !== "." && !(await existe(path.join(vault, topo))));
  }
  const exigeExplicito = motivosDoConteudo(caminho, conteudo, antes, { criando: criar, pastaNova });

  return executar(vault, {
    ferramenta,
    caminho,
    justificativa,
    confirmado,
    simular,
    exigeExplicito,
    diff: diffSimples(antes, conteudo),
    aplicar: async () => {
      await mkdir(path.dirname(alvo), { recursive: true });
      await writeFile(alvo, conteudo, "utf8");
    },
    reverter: async () => {
      if (criar) await rm(alvo, { force: true });
      else await writeFile(alvo, antes, "utf8");
    },
    indice: { atualizar: [limparRel(caminho)] },
    arquivos: [limparRel(caminho)],
    depois: () => avisosDaNota(vault, limparRel(caminho)),
  });
}

export const criarNota = (vault, args) => serializar(() => gravarConteudo(vault, { ...args, ferramenta: "criar_nota", criar: true }));
export const editarNota = (vault, args) => serializar(() => gravarConteudo(vault, { ...args, ferramenta: "editar_nota" }));

export function editarTrecho(vault, { caminho, de, para, todas = false, justificativa, confirmado, simular }) {
  return serializar(async () => {
    if (!de) throw new Error('"de" (o trecho a substituir) não pode ser vazio');
    const alvo = absoluto(vault, caminho);
    if (!(await existe(alvo))) throw new Error(`Nota não encontrada: ${caminho}`);
    const atual = await readFile(alvo, "utf8");
    const partes = atual.split(de);
    const ocorrencias = partes.length - 1;
    if (ocorrencias === 0) throw new Error(`Trecho não encontrado em ${caminho}. Confira espaços e acentos, ou use ler_nota.`);
    if (ocorrencias > 1 && !todas) {
      throw new Error(`O trecho aparece ${ocorrencias} vezes em ${caminho}. Amplie o trecho para ficar único, ou passe todas:true.`);
    }
    const novo = partes.join(para);
    return gravarConteudo(vault, { ferramenta: "editar_trecho", caminho, conteudo: novo, justificativa, confirmado, simular });
  });
}

// Insere `texto` no fim de uma seção (por título) ou no fim da nota.
export function inserirNaSecao(conteudo, { secao = null, texto }) {
  const bloco = texto.replace(/\s+$/, "");
  if (!secao) return `${conteudo.replace(/\s+$/, "")}\n\n${bloco}\n`;

  const linhas = conteudo.split("\n");
  const titulo = secao.trim();
  const ehTitulo = (linha) => {
    const t = linha.trim();
    return t.replace(/^#{1,6}\s+/, "") === titulo.replace(/^#{1,6}\s+/, "") || t === titulo;
  };
  const inicio = linhas.findIndex(ehTitulo);
  if (inicio === -1) {
    const cabecalho = /^#{1,6}\s/.test(titulo) ? titulo : `## ${titulo}`;
    return `${conteudo.replace(/\s+$/, "")}\n\n${cabecalho}\n\n${bloco}\n`;
  }
  const nivel = (linhas[inicio].match(/^(#{1,6})\s/) || [])[1]?.length ?? 0;
  let fim = linhas.length;
  for (let i = inicio + 1; i < linhas.length; i += 1) {
    const l = linhas[i];
    const outroTitulo = l.match(/^(#{1,6})\s/);
    const fimDeBloco = /^(Topics:|Relevant Notes:|---\s*)$/.test(l.trim());
    if ((outroTitulo && (nivel === 0 || outroTitulo[1].length <= nivel)) || fimDeBloco) {
      fim = i;
      break;
    }
  }
  let ponto = fim;
  while (ponto > inicio + 1 && linhas[ponto - 1].trim() === "") ponto -= 1;
  linhas.splice(ponto, 0, ...bloco.split("\n"));
  return linhas.join("\n");
}

export function acrescentarNaNota(vault, { caminho, texto, secao, justificativa, confirmado, simular }) {
  return serializar(async () => {
    if (!texto || !texto.trim()) throw new Error("texto não pode ser vazio");
    const alvo = absoluto(vault, caminho);
    if (!(await existe(alvo))) throw new Error(`Nota não encontrada: ${caminho}`);
    const atual = await readFile(alvo, "utf8");
    const novo = inserirNaSecao(atual, { secao: secao || null, texto });
    return gravarConteudo(vault, { ferramenta: "acrescentar_na_nota", caminho, conteudo: novo, justificativa, confirmado, simular });
  });
}

// ---------------------------------------------------------------------------
// Mover / renomear / arquivar: o mesmo plano de reescrita de links
// ---------------------------------------------------------------------------

const ehRegistro = (nota) => nota === "ops/escritas.md" || nota.startsWith(`${PASTA_REGISTRO}/`);

async function planejarMovimento(vault, { de, para }) {
  const analise = await analisarVault(vault);
  const { notas, conteudos, resolver: antes } = analise;
  if (!notas.includes(de)) throw new Error(`Nota não encontrada: ${de}`);
  if (de !== para && notas.some((n) => n.toLowerCase() === para.toLowerCase())) throw new Error(`Já existe uma nota em ${para}`);
  const depois = criarResolvedor(notas.map((n) => (n === de ? para : n)));

  const reescritas = [];
  for (const nota of notas) {
    if (ehRegistro(nota)) continue;
    const texto = conteudos.get(nota);
    if (texto === undefined) continue;
    const origemDepois = nota === de ? para : nota;
    const resultado = reescreverLinks(texto, ({ alvo }) => {
      const r = antes(alvo, nota);
      if (!r.caminho) return null;
      const destinoDepois = r.caminho === de ? para : r.caminho;
      // Se o link continua apontando para o mesmo lugar, não se mexe nele.
      if (depois(alvo, origemDepois).caminho === destinoDepois) return null;
      for (const candidato of [linkPara(destinoDepois, origemDepois, r.via, depois), semExt(destinoDepois)]) {
        if (depois(candidato, origemDepois).caminho === destinoDepois) return candidato;
      }
      return null;
    });
    if (resultado.mudou > 0) reescritas.push({ antes: nota, depois: origemDepois, texto: resultado.texto, original: texto, links: resultado.mudou });
  }
  return { conteudos, reescritas };
}

async function moverComLinks(vault, { ferramenta, de, para, justificativa, confirmado, simular, protegerDestino = true }) {
  const origem = absoluto(vault, de);
  const destino = absoluto(vault, para);
  if (!(await existe(origem))) throw new Error(`Nota não encontrada: ${de}`);
  if (await existe(destino)) throw new Error(`Já existe uma nota em ${para}`);

  const { reescritas } = await planejarMovimento(vault, { de, para });
  const outras = reescritas.filter((r) => r.antes !== de);
  const exigeExplicito = [];
  if (emZonaProtegida(de)) exigeExplicito.push(`${primeiroSegmento(de)}/ é zona protegida`);
  if (protegerDestino && emZonaProtegida(para)) exigeExplicito.push(`${primeiroSegmento(para)}/ é zona protegida`);

  const afetadas = outras.map((r) => r.depois);
  return executar(vault, {
    ferramenta,
    caminho: de,
    justificativa,
    confirmado,
    simular,
    exigeExplicito,
    diff: `  - ${de}\n  + ${para}\n  (${outras.length} nota(s) com links ajustados)`,
    aplicar: async () => {
      for (const r of reescritas) await writeFile(path.join(vault, r.antes), r.texto, "utf8");
      await mkdir(path.dirname(destino), { recursive: true });
      await rename(origem, destino);
    },
    reverter: async () => {
      if (await existe(destino)) await rename(destino, origem);
      for (const r of reescritas) await writeFile(path.join(vault, r.antes), r.original, "utf8");
    },
    indice: { remover: [de], atualizar: [para, ...afetadas], embedar: [para] },
    arquivos: [para, ...afetadas],
    removidos: [de],
    depois: async () => {
      const avisos = await avisosDaNota(vault, para);
      return avisos.filter((a) => a.startsWith("Links que não apontam"));
    },
  });
}

export function renomearNota(vault, { caminho, novo_nome, justificativa, confirmado, simular }) {
  return serializar(async () => {
    const limpo = limparRel(caminho);
    if (/[\\/]/.test(novo_nome)) throw new Error("novo_nome não pode ter barra; use mover_nota para trocar de pasta");
    const para = path.posix.join(path.posix.dirname(limpo), `${semExt(novo_nome)}.md`);
    return moverComLinks(vault, { ferramenta: "renomear_nota", de: limpo, para, justificativa, confirmado, simular });
  });
}

export function moverNota(vault, { caminho, destino, justificativa, confirmado, simular }) {
  return serializar(async () => {
    const limpo = limparRel(caminho);
    const pasta = limparRel(destino).replace(/\/+$/, "");
    const para = path.posix.join(pasta, path.posix.basename(limpo));
    if (para === limpo) throw new Error("A nota já está nessa pasta");
    return moverComLinks(vault, { ferramenta: "mover_nota", de: limpo, para, justificativa, confirmado, simular });
  });
}

export function arquivarNota(vault, { caminho, justificativa, confirmado, simular }) {
  return serializar(async () => {
    const limpo = limparRel(caminho);
    const para = path.posix.join("Arquivo", limpo);
    return moverComLinks(vault, { ferramenta: "arquivar_nota", de: limpo, para, justificativa, confirmado, simular, protegerDestino: false });
  });
}

// ---------------------------------------------------------------------------
// Apagar de verdade
// ---------------------------------------------------------------------------

export function apagarNota(vault, { caminho, justificativa, confirmado, simular }) {
  return serializar(async () => {
    const limpo = limparRel(caminho);
    const alvo = absoluto(vault, limpo);
    if (!(await existe(alvo))) throw new Error(`Nota não encontrada: ${caminho}`);
    if (ehRegistro(limpo)) throw new Error("O registro de escritas não pode ser apagado");
    const original = await readFile(alvo, "utf8");

    const { notas, conteudos, resolver } = await analisarVault(vault);
    // Links que apontavam para a nota viram texto comum (alias, ou o nome).
    const reescritas = [];
    for (const nota of notas) {
      if (nota === limpo || ehRegistro(nota)) continue;
      const texto = conteudos.get(nota);
      if (texto === undefined) continue;
      const r = reescreverLinks(texto, ({ alvo: a, sufixoAlias }) => {
        if (resolver(a, nota).caminho !== limpo) return null;
        const alias = sufixoAlias.replace(/^\\?\|/, "").trim();
        return { texto: alias || path.posix.basename(semExt(a.trim())) };
      });
      if (r.mudou > 0) reescritas.push({ nota, texto: r.texto, original: texto });
    }

    const exigeExplicito = emZonaProtegida(limpo) ? [`${primeiroSegmento(limpo)}/ é zona protegida`] : [];
    const afetadas = reescritas.map((r) => r.nota);
    return executar(vault, {
      ferramenta: "apagar_nota",
      caminho: limpo,
      justificativa,
      confirmado,
      simular,
      exigeExplicito,
      diff: `  - ${limpo}  (apagada)\n  (${reescritas.length} nota(s) tiveram o link virado texto comum)`,
      aplicar: async () => {
        for (const r of reescritas) await writeFile(path.join(vault, r.nota), r.texto, "utf8");
        await rm(alvo, { force: true });
      },
      reverter: async () => {
        await writeFile(alvo, original, "utf8");
        for (const r of reescritas) await writeFile(path.join(vault, r.nota), r.original, "utf8");
      },
      indice: { remover: [limpo], atualizar: afetadas, embedar: [] },
      arquivos: afetadas,
      removidos: [limpo],
    }).then((resultado) => {
      if (resultado.aplicado) {
        resultado.recuperavel = "A nota continua no histórico do GitHub: está no commit anterior a este.";
      }
      return resultado;
    });
  });
}

// ---------------------------------------------------------------------------
// Conectar notas
// ---------------------------------------------------------------------------

const RELACAO_GENERICA = new Set(["relacionado", "relacionada", "ver também", "ver tambem", "relaciona-se com", "relacionado com", "veja também", "ligado", "conexão", "conexao", "tema parecido", "mesmo assunto"]);

function validarRelacao(relacao, minimo = 12) {
  const texto = String(relacao || "").trim();
  if (texto.length < minimo || RELACAO_GENERICA.has(texto.toLowerCase())) {
    throw new Error(
      '"relacao" precisa dizer POR QUE as notas se ligam (ex.: "estende X acrescentando Y", "contradiz X porque Z"). "Relacionado" não é uma relação.',
    );
  }
  return texto;
}

// Insere a linha `- [[alvo]] -- relação` no bloco "Relevant Notes:" da nota
// (ou na seção indicada), antes de "Topics:" quando o bloco ainda não existe.
export function inserirLinhaDeLink(conteudo, { secao = "Relevant Notes:", linha }) {
  const linhas = conteudo.split("\n");
  const ehInicio = (l) => l.trim() === secao.trim() || l.trim().replace(/^#{1,6}\s+/, "") === secao.trim().replace(/^#{1,6}\s+/, "");
  if (linhas.some(ehInicio)) return inserirNaSecao(conteudo, { secao, texto: linha });

  if (secao.trim() === "Relevant Notes:") {
    const idxTopics = linhas.findIndex((l) => l.trim() === "Topics:");
    if (idxTopics >= 0) {
      linhas.splice(idxTopics, 0, "Relevant Notes:", linha, "");
      return linhas.join("\n");
    }
    return `${conteudo.replace(/\s+$/, "")}\n\n---\n\nRelevant Notes:\n${linha}\n`;
  }
  return inserirNaSecao(conteudo, { secao, texto: linha });
}

async function textoDoLink(vault, destino, origem, resolver) {
  const nome = path.posix.basename(semExt(destino));
  return resolver.nomeRepetido(nome) ? semExt(destino) : nome;
}

async function conectar(vault, { ferramenta, origem, destino, relacao, secao, bidirecional = false, relacaoInversa, justificativa, confirmado, simular, minimoRelacao = 12 }) {
  const de = limparRel(origem);
  const para = limparRel(destino);
  const arqDe = absoluto(vault, de);
  const arqPara = absoluto(vault, para);
  if (!(await existe(arqDe))) throw new Error(`Nota não encontrada: ${origem}`);
  if (!(await existe(arqPara))) throw new Error(`Nota não encontrada: ${destino}`);
  if (de === para) throw new Error("Uma nota não se liga a si mesma");
  const texto = validarRelacao(relacao, minimoRelacao);
  const inversa = bidirecional ? validarRelacao(relacaoInversa, minimoRelacao) : null;

  const { conteudos, resolver } = await analisarVault(vault);
  const jaLiga = (a, b) => {
    const conteudo = conteudos.get(a) || "";
    const re = /\[\[([^\]\n]+?)\]\]/g;
    let m;
    while ((m = re.exec(conteudo)) !== null) {
      const alvo = m[1].split("|")[0].split("#")[0].replace(/\\+$/, "");
      if (resolver(alvo, a).caminho === b) return true;
    }
    return false;
  };

  const trocas = [];
  if (!jaLiga(de, para)) {
    const linha = `- [[${await textoDoLink(vault, para, de, resolver)}]] -- ${texto}`;
    trocas.push({ caminho: de, antes: conteudos.get(de), depois: inserirLinhaDeLink(conteudos.get(de), { secao: secao || "Relevant Notes:", linha }) });
  }
  if (bidirecional && !jaLiga(para, de)) {
    const linha = `- [[${await textoDoLink(vault, de, para, resolver)}]] -- ${inversa}`;
    trocas.push({ caminho: para, antes: conteudos.get(para), depois: inserirLinhaDeLink(conteudos.get(para), { secao: "Relevant Notes:", linha }) });
  }
  if (trocas.length === 0) {
    return { aplicado: false, ferramenta, caminho: de, justificativa, aviso: `${de} já liga para ${para}; nada a fazer.` };
  }

  const exigeExplicito = trocas.flatMap((t) => motivosDoConteudo(t.caminho, t.depois, t.antes));
  const caminhos = trocas.map((t) => t.caminho);
  return executar(vault, {
    ferramenta,
    caminho: de,
    justificativa,
    confirmado,
    simular,
    exigeExplicito,
    diff: trocas.map((t) => `${t.caminho}\n${diffSimples(t.antes, t.depois)}`).join("\n"),
    aplicar: async () => {
      for (const t of trocas) await writeFile(path.join(vault, t.caminho), t.depois, "utf8");
    },
    reverter: async () => {
      for (const t of trocas) await writeFile(path.join(vault, t.caminho), t.antes, "utf8");
    },
    indice: { atualizar: caminhos, embedar: caminhos },
    arquivos: caminhos,
    depois: () => avisosDaNota(vault, de).then((a) => a.filter((x) => x.startsWith("Links que não apontam"))),
  });
}

export function conectarNotas(vault, args) {
  return serializar(() => conectar(vault, { ferramenta: "conectar_notas", origem: args.origem, destino: args.destino, relacao: args.relacao, bidirecional: args.bidirecional, relacaoInversa: args.relacao_inversa, justificativa: args.justificativa, confirmado: args.confirmado, simular: args.simular }));
}

export function adicionarAoMapa(vault, args) {
  return serializar(() => conectar(vault, { ferramenta: "adicionar_ao_mapa", origem: args.mapa, destino: args.nota, relacao: args.descricao, secao: args.secao || "## Notas", justificativa: args.justificativa, confirmado: args.confirmado, simular: args.simular, minimoRelacao: 8 }));
}
