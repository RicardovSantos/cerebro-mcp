import assert from "node:assert/strict";
import { test } from "node:test";
import { rerankear } from "../reranker.mjs";

test("rerankear ordena candidato relevante acima de irrelevante", async () => {
  const candidatos = [
    { caminho: "irrelevante.md", texto: "Animações de revelação por IntersectionObserver devem respeitar prefers-reduced-motion" },
    { caminho: "relevante.md", texto: "O Portal migrou de PagSeguro para Mercado Pago como provedor único de pagamentos" },
  ];
  const resultado = await rerankear("por que escolhemos mercado pago", candidatos);
  assert.equal(resultado[0].caminho, "relevante.md");
  assert.ok(resultado[0].score > resultado[1].score);
});

test("rerankear preserva todos os candidatos, só reordena", async () => {
  const candidatos = [
    { caminho: "a.md", texto: "texto a" },
    { caminho: "b.md", texto: "texto b" },
    { caminho: "c.md", texto: "texto c" },
  ];
  const resultado = await rerankear("consulta qualquer", candidatos);
  assert.equal(resultado.length, 3);
  assert.deepEqual(new Set(resultado.map((r) => r.caminho)), new Set(["a.md", "b.md", "c.md"]));
});

test("rerankear com lista vazia devolve lista vazia", async () => {
  const resultado = await rerankear("consulta", []);
  assert.deepEqual(resultado, []);
});

test("rerankear devolve score entre 0 e 1", async () => {
  const candidatos = [{ caminho: "x.md", texto: "qualquer coisa" }];
  const resultado = await rerankear("consulta", candidatos);
  assert.ok(resultado[0].score >= 0 && resultado[0].score <= 1);
});
