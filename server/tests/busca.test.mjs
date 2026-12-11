import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compactarResultado, conexoesPrincipais, deduplicarConexoes, expandirPorGrafo, fundirRrf, montarResultado,
} from "../busca.mjs";

test("RRF favorece o que aparece bem nas duas listas", () => {
  const semantico = [{ caminho: "a.md" }, { caminho: "b.md" }, { caminho: "c.md" }];
  const lexico = [{ caminho: "c.md" }, { caminho: "a.md" }, { caminho: "d.md" }];
  const fundido = fundirRrf([semantico, lexico], 60);
  assert.equal(fundido[0].caminho, "a.md", "1º e 2º lugar deve bater c.md (1º e 3º)");
  assert.ok(fundido.some((item) => item.caminho === "d.md"), "item de uma lista só permanece");
});

test("RRF com uma lista vazia devolve a outra na ordem", () => {
  const fundido = fundirRrf([[{ caminho: "x.md" }, { caminho: "y.md" }], []], 60);
  assert.deepEqual(fundido.map((item) => item.caminho), ["x.md", "y.md"]);
});

const GRAFO = {
  "a.md": { saida: [{ alvo: "b", relacao: "sustenta a", caminho: "b.md" }], entrada: [] },
  "b.md": { saida: [], entrada: [{ origem: "a.md", relacao: "sustenta a" }] },
  "c.md": { saida: [], entrada: [] },
};

test("expandirPorGrafo puxa vizinho de saída com a relação", () => {
  const vizinhos = expandirPorGrafo(GRAFO, ["a.md"], 5);
  assert.equal(vizinhos.length, 1);
  assert.equal(vizinhos[0].caminho, "b.md");
  assert.equal(vizinhos[0].relacao, "sustenta a");
  assert.equal(vizinhos[0].via, "a.md");
});

test("expandirPorGrafo puxa vizinho de entrada (backlink)", () => {
  const vizinhos = expandirPorGrafo(GRAFO, ["b.md"], 5);
  assert.equal(vizinhos[0].caminho, "a.md");
});

test("expandirPorGrafo não repete quem já está no resultado", () => {
  assert.deepEqual(expandirPorGrafo(GRAFO, ["a.md", "b.md"], 5), []);
});

test("montarResultado devolve campos estruturados, não trecho cru", () => {
  const markdown = `---
description: "afirma algo específico"
contexto: "por que importa"
alternativas: "o que foi descartado"
implicacoes: "o que decorre"
---

# título da nota

corpo aqui.

Relevant Notes:
- [[b]] -- sustenta a`;
  const resultado = montarResultado("a.md", markdown, GRAFO);
  assert.equal(resultado.afirmacao, "título da nota");
  assert.equal(resultado.description, "afirma algo específico");
  assert.equal(resultado.contexto, "por que importa");
  assert.equal(resultado.alternativas, "o que foi descartado");
  assert.equal(resultado.implicacoes, "o que decorre");
  assert.equal(resultado.conexoes[0].nota, "b");
  assert.equal(resultado.conexoes[0].relacao, "sustenta a");
  assert.ok(resultado.trecho.includes("corpo aqui"));
  assert.ok(!resultado.trecho.includes("description:"), "frontmatter não vaza no trecho");
});

test("montarResultado lê tipo também do campo em português", () => {
  const resultado = montarResultado("a.md", "---\ntipo: decisao\n---\n\n# x\n", {});
  assert.equal(resultado.tipo, "decisao");
});

test("deduplicarConexoes junta o mesmo destino e fica com a relação escrita", () => {
  const lista = [
    { nota: "nota-b", relacao: "" },
    { nota: "../Mapa-Projetos", relacao: "" },
    { nota: "Projetos/Mapa-Projetos.md", relacao: "" },
    { nota: "nota-b", relacao: "sustenta a decisão" },
  ];
  const resultado = deduplicarConexoes(lista);
  assert.equal(resultado.length, 2);
  assert.deepEqual(resultado[0], { nota: "nota-b", relacao: "sustenta a decisão" });
  assert.equal(resultado[1].nota, "../Mapa-Projetos");
});

test("conexoesPrincipais põe relação escrita primeiro e mapa por último", () => {
  const lista = [
    { nota: "Mapa-Perfume", relacao: "mapa do projeto" },
    { nota: "sem-relacao", relacao: "" },
    { nota: "com-relacao", relacao: "a decisão que esta reverte" },
    { nota: "outra-com-relacao", relacao: "o preço vigente" },
  ];
  const escolhidas = conexoesPrincipais(lista, 3).map((item) => item.nota);
  assert.deepEqual(escolhidas, ["com-relacao", "outra-com-relacao", "sem-relacao"]);
});

test("compactarResultado devolve afirmação, status e no máximo 3 conexões", () => {
  const markdown = `---
description: "preço vigente do kit"
contexto: "contexto longo que não deve aparecer"
alternativas: "alternativa longa"
status: ativo
---

# o preço passou para 37,90

Corpo longo da nota que não deve aparecer no modo compacto.

Relevant Notes:
- [[a]] -- primeira
- [[b]] -- segunda
- [[c]] -- terceira
- [[d]] -- quarta
- [[Mapa-Perfume]]`;
  const grafo = { "x.md": { saida: [], entrada: [{ origem: "y.md", relacao: "" }, { origem: "z.md", relacao: "r" }] } };
  const completo = montarResultado("x.md", markdown, grafo, { score: 0.9 });
  const compacto = compactarResultado(completo);

  assert.deepEqual(Object.keys(compacto).sort(), [
    "afirmacao", "caminho", "citada_por", "conexoes", "description", "outras_conexoes", "score", "status",
  ]);
  assert.equal(compacto.afirmacao, "o preço passou para 37,90");
  assert.equal(compacto.status, "ativo");
  assert.deepEqual(compacto.conexoes.map((item) => item.nota), ["a", "b", "c"]);
  assert.equal(compacto.outras_conexoes, 2);
  assert.equal(compacto.citada_por, 2, "no compacto, citada_por vira só a contagem");
  assert.equal(compacto.score, 0.9);
  assert.ok(JSON.stringify(compacto).length < JSON.stringify(completo).length / 2);
});

test("compactarResultado mantém puxado_por e relação dos adjacentes", () => {
  const completo = montarResultado("x.md", "# x\n", {}, { puxado_por: "a.md", relacao: "contradiz", score: 0.1 });
  const compacto = compactarResultado(completo);
  assert.equal(compacto.puxado_por, "a.md");
  assert.equal(compacto.relacao, "contradiz");
  assert.ok(!("outras_conexoes" in compacto));
  assert.ok(!("citada_por" in compacto));
});
