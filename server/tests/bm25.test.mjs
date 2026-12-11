import assert from "node:assert/strict";
import { test } from "node:test";
import { buscarBm25, construirIndiceBm25, tokenizar } from "../bm25.mjs";

test("tokenizar remove acento, pontuação e caixa", () => {
  assert.deepEqual(tokenizar("Estratégia: pullback, no WIN!"), ["estrategia", "pullback", "no", "win"]);
});

test("BM25 pesa termo raro acima de termo comum", () => {
  const indice = construirIndiceBm25([
    { caminho: "a.md", texto: "estrategia de pullback no win" },
    { caminho: "b.md", texto: "estrategia de reversao no win" },
    { caminho: "c.md", texto: "estrategia de rompimento no win" },
  ]);
  const resultados = buscarBm25(indice, "estrategia pullback", 10);
  assert.equal(resultados[0].caminho, "a.md", "a nota com o termo raro deve vir primeiro");
  assert.ok(resultados[0].score > (resultados[1]?.score ?? 0));
});

test("BM25 satura frequência — repetir não escala linearmente", () => {
  const indice = construirIndiceBm25([
    { caminho: "uma.md", texto: "portal sistema sistema sistema sistema" },
    { caminho: "trinta.md", texto: `portal ${"sistema ".repeat(30)}` },
  ]);
  const resultados = buscarBm25(indice, "sistema", 10);
  const razao = resultados[0].score / resultados[1].score;
  assert.ok(razao < 2, `saturação esperada, razão foi ${razao}`);
});

test("BM25 normaliza por tamanho do documento", () => {
  const indice = construirIndiceBm25([
    { caminho: "curta.md", texto: "mercado pago" },
    { caminho: "longa.md", texto: `mercado pago ${"enchimento ".repeat(200)}` },
  ]);
  const resultados = buscarBm25(indice, "mercado pago", 10);
  assert.equal(resultados[0].caminho, "curta.md");
});

test("BM25 ignora nota sem nenhum termo da consulta", () => {
  const indice = construirIndiceBm25([
    { caminho: "a.md", texto: "mercado pago" },
    { caminho: "b.md", texto: "assunto totalmente diferente" },
  ]);
  const resultados = buscarBm25(indice, "mercado", 10);
  assert.equal(resultados.length, 1);
  assert.equal(resultados[0].caminho, "a.md");
});

test("BM25 respeita o limite", () => {
  const indice = construirIndiceBm25([
    { caminho: "a.md", texto: "termo" },
    { caminho: "b.md", texto: "termo" },
    { caminho: "c.md", texto: "termo" },
  ]);
  assert.equal(buscarBm25(indice, "termo", 2).length, 2);
});
