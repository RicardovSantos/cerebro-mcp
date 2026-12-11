import assert from "node:assert/strict";
import { access, mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, afterEach, test } from "node:test";
import { criarResolvedor } from "../links.mjs";
import { analisarVault } from "../grafo.mjs";
import {
  acrescentarNaNota, adicionarAoMapa, apagarNota, arquivarNota, conectarNotas, criarNota,
  editarNota, editarTrecho, moverNota, renomearNota,
} from "../escrita.mjs";
import { saudeDoCerebro, sugerirConexoes } from "../organizacao.mjs";
import { reconstruirIndice, invalidarCaches } from "../semantic.mjs";

let vault;
const J = "teste automatizado";

async function nota(rel, texto) {
  const arq = path.join(vault, rel);
  await mkdir(path.dirname(arq), { recursive: true });
  await writeFile(arq, texto, "utf8");
}
const ler = (rel) => readFile(path.join(vault, rel), "utf8");
const existe = (rel) => access(path.join(vault, rel)).then(() => true, () => false);
const fm = (extra = "") => `---\ndescription: "d"\ncontexto: "c"\n${extra}---\n\n`;

beforeEach(async () => {
  vault = await mkdtemp(path.join(tmpdir(), "vn-"));
  process.env.INDEX_DIR = path.join(vault, "..", `idx-${path.basename(vault)}`);
});
afterEach(async () => {
  invalidarCaches();
  await rm(vault, { recursive: true, force: true });
});

// --- resolvedor -----------------------------------------------------------

test("resolvedor entende nome, caminho relativo e caminho da raiz", () => {
  const r = criarResolvedor(["Projetos/Demo/demo.md", "Areas/exemplo.md", "Recursos/x/index.md", "Projetos/Demo/index.md"]);
  assert.equal(r("demo", "Areas/exemplo.md").caminho, "Projetos/Demo/demo.md");
  assert.equal(r("../Areas/exemplo", "Projetos/Demo/demo.md").caminho, "Areas/exemplo.md");
  assert.equal(r("Areas/exemplo", "Projetos/Demo/demo.md").caminho, "Areas/exemplo.md");
  assert.equal(r("Areas/exemplo\\", "Projetos/Demo/demo.md").caminho, "Areas/exemplo.md");
});

test("nome repetido: vale o da mesma pasta, senão é ambíguo e não adivinha", () => {
  const r = criarResolvedor(["A/index.md", "B/index.md", "A/nota.md", "C/nota2.md"]);
  assert.equal(r("index", "A/nota.md").caminho, "A/index.md");
  const amb = r("index", "C/nota2.md");
  assert.equal(amb.caminho, null);
  assert.equal(amb.motivo, "ambiguo");
  assert.equal(r("B/index", "C/nota2.md").caminho, "B/index.md");
  assert.equal(r("nao-existe", "C/nota2.md").motivo, "inexistente");
});

// --- grafo ----------------------------------------------------------------

test("grafo liga links com caminho e aponta quebrados e ambíguos", async () => {
  await nota("Projetos/a.md", `${fm()}[[../Areas/b]] e [[Areas/b|alias]] e [[fantasma]] e [[index]]`);
  await nota("Areas/b.md", fm());
  await nota("Areas/index.md", fm());
  await nota("Recursos/index.md", fm());
  const a = await analisarVault(vault);
  assert.equal(a.grafo["Projetos/a.md"].saida.filter((l) => l.caminho === "Areas/b.md").length, 2);
  assert.equal(a.grafo["Areas/b.md"].entrada.length, 2);
  assert.deepEqual(a.quebrados.map((q) => q.alvo), ["fantasma"]);
  assert.equal(a.ambiguos.length, 1);
});

// --- escrita --------------------------------------------------------------

test("criar grava direto, sem confirmado", async () => {
  await mkdir(path.join(vault, "Projetos"));
  const r = await criarNota(vault, { caminho: "Projetos/n.md", conteudo: `${fm()}oi`, justificativa: J });
  assert.equal(r.aplicado, true);
  assert.equal(r.sincronizado, false); // sem token configurado
  assert.ok(await existe("ops/sync-pendentes.json"));
});

test("editar_trecho troca só o trecho e recusa trecho repetido", async () => {
  await nota("Projetos/n.md", `${fm()}um dois dois tres`);
  await assert.rejects(editarTrecho(vault, { caminho: "Projetos/n.md", de: "dois", para: "2", justificativa: J }), /2 vezes/);
  await editarTrecho(vault, { caminho: "Projetos/n.md", de: "um", para: "1", justificativa: J });
  assert.ok((await ler("Projetos/n.md")).includes("1 dois dois tres"));
  await editarTrecho(vault, { caminho: "Projetos/n.md", de: "dois", para: "2", todas: true, justificativa: J });
  assert.ok((await ler("Projetos/n.md")).includes("1 2 2 tres"));
  await assert.rejects(editarTrecho(vault, { caminho: "Projetos/n.md", de: "xyz", para: "q", justificativa: J }), /não encontrado/);
});

test("acrescentar_na_nota põe o texto no fim da seção pedida", async () => {
  await nota("Projetos/n.md", `${fm()}## Decisões\n- a\n\n## Outra\n- z\n`);
  await acrescentarNaNota(vault, { caminho: "Projetos/n.md", texto: "- b", secao: "## Decisões", justificativa: J });
  const t = await ler("Projetos/n.md");
  assert.ok(t.indexOf("- b") > t.indexOf("- a") && t.indexOf("- b") < t.indexOf("## Outra"));
  await acrescentarNaNota(vault, { caminho: "Projetos/n.md", texto: "fim", justificativa: J });
  assert.ok((await ler("Projetos/n.md")).trimEnd().endsWith("fim"));
});

test("renomear mantém links de nome, caminho e alias apontando para a mesma nota", async () => {
  await nota("Areas/alvo.md", fm());
  await nota("Projetos/p.md", `${fm()}[[alvo]] [[../Areas/alvo|ver]] [[Areas/alvo#sec]]`);
  await renomearNota(vault, { caminho: "Areas/alvo.md", novo_nome: "novo", justificativa: J });
  assert.ok(await existe("Areas/novo.md"));
  const a = await analisarVault(vault);
  assert.equal(a.quebrados.length, 0);
  assert.equal(a.grafo["Areas/novo.md"].entrada.length, 3);
  assert.ok((await ler("Projetos/p.md")).includes("|ver]]"));
  assert.ok((await ler("Projetos/p.md")).includes("#sec]]"));
});

test("mover ajusta links relativos dentro da nota movida e de quem a cita", async () => {
  await nota("Areas/x.md", fm());
  await nota("Projetos/m.md", `${fm()}[[../Areas/x]]`);
  await nota("Projetos/cita.md", `${fm()}[[../Projetos/m]]`);
  await moverNota(vault, { caminho: "Projetos/m.md", destino: "Recursos/fundo", justificativa: J });
  assert.ok(await existe("Recursos/fundo/m.md"));
  const a = await analisarVault(vault);
  assert.equal(a.quebrados.length, 0, JSON.stringify(a.quebrados));
  assert.equal(a.grafo["Recursos/fundo/m.md"].saida[0].caminho, "Areas/x.md");
  assert.equal(a.grafo["Projetos/cita.md"].saida[0].caminho, "Recursos/fundo/m.md");
});

test("mover entre pastas com nome repetido não cria ambiguidade", async () => {
  await nota("A/index.md", fm());
  await nota("B/n.md", `${fm()}[[../A/index]]`);
  await moverNota(vault, { caminho: "B/n.md", destino: "C", justificativa: J });
  const a = await analisarVault(vault);
  assert.equal(a.quebrados.length + a.ambiguos.length, 0);
});

test("arquivar grava direto, tira a nota do grafo e não quebra o link", async () => {
  await nota("Projetos/v.md", fm());
  await nota("Projetos/c.md", `${fm()}[[v]]`);
  const r = await arquivarNota(vault, { caminho: "Projetos/v.md", justificativa: J });
  assert.equal(r.aplicado, true);
  assert.ok(await existe("Arquivo/Projetos/v.md"));
  const a = await analisarVault(vault);
  assert.equal(a.quebrados.length, 0);
  assert.equal(a.grafo["Projetos/v.md"], undefined);
});

test("apagar remove a nota de verdade e vira texto o link que apontava para ela", async () => {
  await nota("Projetos/v.md", fm());
  await nota("Projetos/c.md", `${fm()}veja [[v]] e [[v|o apelido]]`);
  const r = await apagarNota(vault, { caminho: "Projetos/v.md", justificativa: J });
  assert.equal(r.aplicado, true);
  assert.equal(await existe("Projetos/v.md"), false);
  const c = await ler("Projetos/c.md");
  assert.ok(!c.includes("[["));
  assert.ok(c.includes("veja v e o apelido"));
});

test("apagar não mexe no registro de escritas", async () => {
  await mkdir(path.join(vault, "Projetos"));
  await criarNota(vault, { caminho: "Projetos/n.md", conteudo: `${fm()}x`, justificativa: J });
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  await assert.rejects(apagarNota(vault, { caminho: `ops/escritas/${dia}.md`, justificativa: J, confirmado: true }), /registro/i);
});

// --- proteções ------------------------------------------------------------

test("campos de autorização humana só gravam com confirmado:true explícito", async () => {
  const conteudo = `---\ndescription: d\ncontexto: c\ntype: estrategia\nstatus: aprovada\nautorizado_por: Alice\ndata_autorizacao: 2026-01-01\nversao_autorizada: v1\nautorizacao_via: confirmacao-mcp\n---\ncorpo`;
  const sem = await criarNota(vault, { caminho: "Projetos/Estrategia-Demo/e.md", conteudo, justificativa: J });
  assert.equal(sem.aplicado, false);
  assert.match(sem.exige_confirmacao_explicita.join(" "), /campos de autorização humana/);
  assert.equal(await existe("Projetos/Estrategia-Demo/e.md"), false);
  const com = await criarNota(vault, { caminho: "Projetos/Estrategia-Demo/e.md", conteudo, justificativa: J, confirmado: true });
  assert.equal(com.aplicado, true);
});

test("autorização sem autorizacao_via é rejeitada mesmo com confirmado", async () => {
  const conteudo = `---\ndescription: d\ncontexto: c\nautorizado_por: Alice\n---\ncorpo`;
  await assert.rejects(criarNota(vault, { caminho: "Projetos/e.md", conteudo, justificativa: J, confirmado: true }), /autorizacao_via/);
});

test("aprovada sem os três campos é rejeitada", async () => {
  const conteudo = `---\ndescription: d\ncontexto: c\ntype: estrategia\nstatus: aprovada\n---\ncorpo`;
  await assert.rejects(criarNota(vault, { caminho: "Projetos/e.md", conteudo, justificativa: J, confirmado: true }), /exige/);
});

test("editar nota já autorizada sem mexer nos campos não pede confirmação extra", async () => {
  const base = `---\ndescription: d\ncontexto: c\ntype: estrategia\nstatus: aprovada\nautorizado_por: Alice\ndata_autorizacao: 2026-01-01\nversao_autorizada: v1\nautorizacao_via: confirmacao-mcp\n---\ncorpo`;
  await nota("Projetos/e.md", base);
  const r = await editarTrecho(vault, { caminho: "Projetos/e.md", de: "corpo", para: "corpo novo", justificativa: J });
  assert.equal(r.aplicado, true);
});

test("zonas protegidas e credenciais pedem confirmado", async () => {
  const t = await criarNota(vault, { caminho: "templates/t.md", conteudo: "x", justificativa: J });
  assert.equal(t.aplicado, false);
  const c = await criarNota(vault, { caminho: "Projetos/c.md", conteudo: `${fm()}api_key: abcdef123456789`, justificativa: J });
  assert.equal(c.aplicado, false);
  assert.match(c.exige_confirmacao_explicita.join(" "), /credencial/);
  const pasta = await criarNota(vault, { caminho: "PastaNova/c.md", conteudo: `${fm()}ok`, justificativa: J });
  assert.equal(pasta.aplicado, false);
});

test("justificativa vazia é recusada", async () => {
  await assert.rejects(criarNota(vault, { caminho: "Projetos/n.md", conteudo: "x", justificativa: " " }), /justificativa/);
});

test("caminho fora do vault é recusado", async () => {
  await assert.rejects(criarNota(vault, { caminho: "../fora.md", conteudo: "x", justificativa: J }), /fora do vault/);
});

// --- conexão --------------------------------------------------------------

test("conectar_notas escreve a relação no bloco Relevant Notes e recusa relação vazia de sentido", async () => {
  await nota("Projetos/a.md", `${fm()}corpo\n\nRelevant Notes:\n\nTopics:\n- [[mapa]]\n`);
  await nota("Projetos/b.md", fm());
  await assert.rejects(conectarNotas(vault, { origem: "Projetos/a.md", destino: "Projetos/b.md", relacao: "relacionado", justificativa: J }), /POR QUE/);
  await conectarNotas(vault, { origem: "Projetos/a.md", destino: "Projetos/b.md", relacao: "b estende a com o backtest de março", justificativa: J });
  const a = await ler("Projetos/a.md");
  assert.ok(a.includes("- [[b]] -- b estende a com o backtest de março"));
  assert.ok(a.indexOf("[[b]]") < a.indexOf("Topics:"));
  const de_novo = await conectarNotas(vault, { origem: "Projetos/a.md", destino: "Projetos/b.md", relacao: "b estende a com o backtest de março", justificativa: J });
  assert.equal(de_novo.aplicado, false);
});

test("adicionar_ao_mapa inclui a nota na seção Notas do mapa", async () => {
  await nota("Projetos/mapa.md", `---\ndescription: d\ntype: moc\n---\n\n## Notas\n- [[x]] -- um\n`);
  await nota("Projetos/y.md", fm());
  await adicionarAoMapa(vault, { mapa: "Projetos/mapa.md", nota: "Projetos/y.md", descricao: "afirma y", justificativa: J });
  assert.ok((await ler("Projetos/mapa.md")).includes("- [[y]] -- afirma y"));
});

// --- índice e organização -------------------------------------------------

test("reconstruir_indice monta busca, vetores e grafo; sugerir_conexoes acha a parecida", async () => {
  await nota("Projetos/mapa.md", `---\ndescription: "mapa do robô"\ntype: moc\n---\n\n## Notas\n- [[robo-a]] -- a\n`);
  await nota("Projetos/robo-a.md", `${fm()}reversão à média no WIN com RSI sobrecomprado\n\nTopics:\n- [[mapa]]\n`);
  await nota("Projetos/robo-b.md", `${fm()}reversão à média no WIN com RSI e stop curto`);
  await nota("Recursos/cozinha.md", `${fm()}receita de bolo de cenoura`);
  const r = await reconstruirIndice(vault, { embeddings: "todos" });
  assert.equal(r.notas_indexadas, 4);
  assert.equal(r.vetores, 4);
  const s = await sugerirConexoes(vault, "Projetos/robo-a.md", 3);
  assert.equal(s.sugestoes[0].nota, "Projetos/robo-b.md");
  assert.ok(s.sugestoes.every((x) => x.nota !== "Projetos/mapa.md"));
});

test("saude_do_cerebro encontra quebrados, órfãs, sem description e nomes repetidos", async () => {
  await nota("Projetos/a.md", `${fm()}[[EXEMPLO_TECH]]`);
  await nota("Areas/exemplo-tech.md", fm());
  await nota("Projetos/solta.md", `---\ntitle: x\n---\nsó`);
  await nota("Areas/index.md", fm());
  await nota("Recursos/index.md", fm());
  const s = await saudeDoCerebro(vault);
  assert.equal(s.resumo.links_quebrados, 1);
  assert.equal(s.links_quebrados.itens[0].exemplo.talvez[0], "Areas/exemplo-tech.md");
  assert.ok(s.resumo.sem_description >= 1);
  assert.equal(s.resumo.nomes_repetidos, 1);
  assert.ok(s.notas_orfas.itens.includes("Projetos/solta.md"));
});

test("saude_do_cerebro tira do relatório os links quebrados do histórico e o mapa da Entrada", async () => {
  await nota("Projetos/a.md", `${fm()}[[fantasma-real]]`);
  await nota("ops/escritas/2026-10-13.md", "log com [[nota]] e [[nome-antigo]]");
  await nota("ops/specs/spec.md", "exemplo [[alvo]]");
  await nota("ops/queue/archive/lote/resumo.md", "[[nota-que-foi-renomeada]]");
  await nota("ops/tensions/t.md", `${fm()}[[tensao-quebrada]]`);
  await nota("Entrada/Mapa-Entrada.md", `---\ndescription: caixa\ntype: moc\n---\n`);
  const s = await saudeDoCerebro(vault);
  const links = s.links_quebrados.itens.map((i) => i.link).sort();
  assert.deepEqual(links, ["fantasma-real", "tensao-quebrada"], "só notas de conteúdo e ops vivo ficam na lista");
  assert.equal(s.resumo.links_quebrados, 2);
  assert.equal(s.resumo.links_quebrados_em_historico, 4);
  assert.equal(s.historico_fora_da_lista.links_quebrados, 4);
  assert.equal(s.resumo.entrada_parada, 0, "o mapa da Entrada não é material parado");
});
