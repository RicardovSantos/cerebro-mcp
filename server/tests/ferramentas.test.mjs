import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, test } from "node:test";

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, "..", "server.mjs");
const buildPath = path.join(here, "..", "build-index.mjs");

let vaultDir;
let indexDir;
let servidor;
const PORT = 34590;
const base = () => `http://127.0.0.1:${PORT}`;

async function chamar(nome, argumentos) {
  const resposta = await fetch(`${base()}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: nome, arguments: argumentos },
    }),
  });
  const texto = await resposta.text();
  const linhaJson = texto.split("\n").find((linha) => linha.startsWith("data: ")) || texto;
  const corpo = JSON.parse(linhaJson.replace(/^data: /, ""));
  return corpo.result;
}

before(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "ferr-vault-"));
  indexDir = await mkdtemp(path.join(tmpdir(), "ferr-index-"));
  const arquivos = {
    "Projetos/mercado-pago.md": `---
description: "O Portal migrou de PagSeguro para Mercado Pago como provedor único"
contexto: "Define qual provedor o Portal integra"
alternativas: "PagSeguro foi a decisão antiga, substituída"
---

# o portal substituiu pagseguro por mercado pago

Corpo da decisão de pagamento.

Relevant Notes:
- [[webhooks-idempotentes]] -- padrão que sustenta a decisão
`,
    "Recursos/webhooks-idempotentes.md": `---
description: "Webhooks idempotentes evitam cobrança duplicada"
---

# webhooks idempotentes

corpo sobre idempotência`,
    "ops/sessions/ruido.md": `---
description: "Registro de encerramento de sessão"
---

# sessão encerrada

marcador`,
  };
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const abs = path.join(vaultDir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, conteudo, "utf8");
  }

  await run(process.execPath, [buildPath], {
    env: { ...process.env, VAULT_DIR: vaultDir, INDEX_DIR: indexDir },
    timeout: 300000,
  });

  servidor = spawn(process.execPath, [serverPath], {
    env: { ...process.env, VAULT_DIR: vaultDir, INDEX_DIR: indexDir, PORT: String(PORT), MCP_TOKEN: "", MCP_ALLOW_NO_AUTH: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await fetch(`${base()}/health`)).ok) return;
    } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("servidor não subiu");
});

after(async () => {
  servidor?.kill();
  await rm(vaultDir, { recursive: true, force: true });
  await rm(indexDir, { recursive: true, force: true });
});

test("pensar_no_cerebro devolve campos estruturados, não trecho cru", async () => {
  const resultado = await chamar("pensar_no_cerebro", { consulta: "provedor de pagamento do portal", detalhe: "completo" });
  const primeiro = resultado.structuredContent.resultados[0];
  assert.equal(primeiro.caminho, "Projetos/mercado-pago.md");
  assert.ok(primeiro.description.includes("Mercado Pago"));
  assert.equal(primeiro.contexto, "Define qual provedor o Portal integra");
  assert.ok(primeiro.alternativas.includes("PagSeguro"));
});

test("pensar_no_cerebro devolve o modo compacto por padrão", async () => {
  const resultado = await chamar("pensar_no_cerebro", { consulta: "provedor de pagamento do portal" });
  const dados = resultado.structuredContent;
  assert.equal(dados.detalhe, "compacto");
  const primeiro = dados.resultados[0];
  assert.equal(primeiro.caminho, "Projetos/mercado-pago.md");
  assert.ok(primeiro.description.includes("Mercado Pago"));
  assert.ok(!("trecho" in primeiro), "compacto não traz trecho");
  assert.ok(!("contexto" in primeiro), "compacto não traz contexto");
  assert.ok(primeiro.conexoes.length <= 3);
});

test("pensar_no_cerebro traz o adjacente sem ter sido perguntado", async () => {
  const resultado = await chamar("pensar_no_cerebro", { consulta: "provedor de pagamento do portal" });
  const caminhos = [
    ...resultado.structuredContent.resultados.map((r) => r.caminho),
    ...resultado.structuredContent.adjacentes.map((r) => r.caminho),
  ];
  assert.ok(caminhos.includes("Recursos/webhooks-idempotentes.md"), "o vizinho de grafo deve aparecer");
});

test("pensar_no_cerebro não devolve ruído de ops/", async () => {
  const resultado = await chamar("pensar_no_cerebro", { consulta: "sessão encerrada marcador" });
  const caminhos = resultado.structuredContent.resultados.map((r) => r.caminho);
  assert.ok(!caminhos.some((c) => c.startsWith("ops/")));
});

test("ler_nota devolve citada_por", async () => {
  const resultado = await chamar("ler_nota", { caminho: "Recursos/webhooks-idempotentes.md" });
  assert.equal(resultado.structuredContent.citada_por[0].nota, "Projetos/mercado-pago.md");
  assert.equal(resultado.structuredContent.citada_por[0].relacao, "padrão que sustenta a decisão");
});

test("buscar_no_cerebro usa BM25 — termo raro rankeia acima", async () => {
  const resultado = await chamar("buscar_no_cerebro", { consulta: "pagseguro" });
  assert.equal(resultado.structuredContent.resultados[0].caminho, "Projetos/mercado-pago.md");
});

test("buscar_no_cerebro e buscar_semantico vêm compactos por padrão e completos quando pedido", async () => {
  for (const ferramenta of ["buscar_no_cerebro", "buscar_semantico"]) {
    const compacto = (await chamar(ferramenta, { consulta: "pagseguro mercado pago" })).structuredContent;
    assert.equal(compacto.detalhe, "compacto", ferramenta);
    assert.ok(compacto.resultados.length > 0, ferramenta);
    assert.ok(compacto.resultados.every((r) => !("trecho" in r) && r.conexoes.length <= 3), ferramenta);
    const completo = (await chamar(ferramenta, { consulta: "pagseguro mercado pago", detalhe: "completo" })).structuredContent;
    assert.equal(completo.detalhe, "completo", ferramenta);
    assert.ok(completo.resultados.every((r) => "trecho" in r), ferramenta);
  }
});
