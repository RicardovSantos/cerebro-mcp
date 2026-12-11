import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFrontmatter, extrairLinks, indexavel } from "../vault.mjs";

test("parseFrontmatter separa campos do corpo", () => {
  const md = `---
description: "Uma frase que afirma algo"
type: nota-projeto
topics: ["empresa", "portal"]
---

# título da nota

Corpo da nota.`;
  const { campos, corpo } = parseFrontmatter(md);
  assert.equal(campos.description, "Uma frase que afirma algo");
  assert.equal(campos.type, "nota-projeto");
  assert.deepEqual(campos.topics, ["empresa", "portal"]);
  assert.ok(corpo.startsWith("# título da nota"));
  assert.ok(!corpo.includes("description:"));
});

test("parseFrontmatter sem frontmatter devolve campos vazios e corpo inteiro", () => {
  const { campos, corpo } = parseFrontmatter("# só corpo\ntexto");
  assert.deepEqual(campos, {});
  assert.equal(corpo, "# só corpo\ntexto");
});

test("parseFrontmatter tolera valor com dois-pontos no meio", () => {
  const md = `---
description: "Decisão: migrar para Mercado Pago"
---
corpo`;
  const { campos } = parseFrontmatter(md);
  assert.equal(campos.description, "Decisão: migrar para Mercado Pago");
});

test("extrairLinks captura alvo e frase de relação", () => {
  const md = `Relevant Notes:
- [[nota alvo um]] -- explica o mecanismo por trás disso
- [[nota alvo dois]] — outra relação com travessão longo
- [[nota alvo tres]]`;
  const links = extrairLinks(md);
  assert.equal(links.length, 3);
  assert.equal(links[0].alvo, "nota alvo um");
  assert.equal(links[0].relacao, "explica o mecanismo por trás disso");
  assert.equal(links[1].alvo, "nota alvo dois");
  assert.equal(links[1].relacao, "outra relação com travessão longo");
  assert.equal(links[2].alvo, "nota alvo tres");
  assert.equal(links[2].relacao, "");
});

test("extrairLinks resolve alias e âncora", () => {
  const links = extrairLinks("veja [[nota real|texto exibido]] e [[outra#secao]]");
  assert.equal(links[0].alvo, "nota real");
  assert.equal(links[1].alvo, "outra");
});

test("indexavel exclui ops, manual e templates", () => {
  assert.equal(indexavel("Projetos/nota.md"), true);
  assert.equal(indexavel("Recursos/Mercado-Financeiro/nota.md"), true);
  assert.equal(indexavel("ops/sessions/x.md"), false);
  assert.equal(indexavel("manual/manual.md"), false);
  assert.equal(indexavel("templates/nota-projeto.md"), false);
});
