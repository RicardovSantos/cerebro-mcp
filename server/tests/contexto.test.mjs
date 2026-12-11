import assert from "node:assert/strict";
import { test } from "node:test";
import { textoContextualizado } from "../contexto.mjs";

const NOTA = `---
description: "O Portal migrou de PagSeguro para Mercado Pago como provedor único"
type: nota-projeto
contexto: "Define qual provedor de pagamento o Portal integra"
alternativas: "PagSeguro foi a decisão antiga, substituída"
implicacoes: "Webhooks de cobrança passam a apontar para o Mercado Pago"
topics: ["portal-clientes"]
---

# o portal substituiu pagseguro por mercado pago

Corpo explicando a decisão.

Relevant Notes:
- [[o portal de clientes vai centralizar o atendimento]] -- visão geral do portal
`;

test("textoContextualizado começa pelo título e pela description", () => {
  const texto = textoContextualizado("Projetos/Portal-Clientes/nota.md", NOTA);
  const primeiraLinha = texto.split("\n")[0];
  assert.ok(primeiraLinha.includes("o portal substituiu pagseguro por mercado pago"));
  assert.ok(texto.includes("O Portal migrou de PagSeguro para Mercado Pago"));
});

test("textoContextualizado inclui contexto, alternativas e implicacoes rotulados", () => {
  const texto = textoContextualizado("Projetos/Portal-Clientes/nota.md", NOTA);
  assert.ok(texto.includes("Por que importa: Define qual provedor"));
  assert.ok(texto.includes("Alternativas descartadas: PagSeguro"));
  assert.ok(texto.includes("Decorre disso: Webhooks de cobrança"));
});

test("textoContextualizado inclui os links com a frase de relação", () => {
  const texto = textoContextualizado("Projetos/Portal-Clientes/nota.md", NOTA);
  assert.ok(texto.includes("Ligado a:"));
  assert.ok(texto.includes("o portal de clientes vai centralizar o atendimento"));
  assert.ok(texto.includes("visão geral do portal"));
});

test("textoContextualizado omite rótulo de campo vazio", () => {
  const semCampos = `---
description: "Só a description"
---

# título

corpo`;
  const texto = textoContextualizado("Projetos/x.md", semCampos);
  assert.ok(!texto.includes("Por que importa:"));
  assert.ok(!texto.includes("Alternativas descartadas:"));
  assert.ok(!texto.includes("Ligado a:"));
});

test("textoContextualizado usa o nome do arquivo quando não há H1", () => {
  const semH1 = `---
description: "Sem cabeçalho"
---

corpo direto`;
  const texto = textoContextualizado("Projetos/nome do arquivo.md", semH1);
  assert.ok(texto.includes("nome do arquivo"));
});

test("textoContextualizado respeita o teto de caracteres", () => {
  const gigante = `---
description: "curta"
---

# t

${"palavra ".repeat(5000)}`;
  const texto = textoContextualizado("Projetos/x.md", gigante);
  assert.ok(texto.length <= 3000);
  assert.ok(texto.includes("curta"), "o contexto deve sobreviver ao corte, não o corpo");
});
