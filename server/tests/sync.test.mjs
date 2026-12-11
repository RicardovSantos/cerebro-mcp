import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { sincronizar } from "../sync.mjs";

const original = globalThis.fetch;
let chamadas;

beforeEach(() => {
  chamadas = [];
  process.env.GITHUB_TOKEN = "t";
  process.env.GITHUB_REPO = "o/r";
  globalThis.fetch = async (url, opcoes = {}) => {
    const metodo = opcoes.method || "GET";
    chamadas.push({ metodo, url: String(url), corpo: opcoes.body ? JSON.parse(opcoes.body) : null });
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status });
    if (url.includes("/contents/")) return json({}, url.includes("existe") ? 200 : 404);
    if (url.includes("/git/ref/heads")) return json({ object: { sha: "topo123456" } });
    if (url.includes("/git/commits/topo")) return json({ tree: { sha: "arv0" } });
    if (url.endsWith("/git/trees")) return json({ sha: "arv1" });
    if (url.endsWith("/git/commits")) return json({ sha: "novocommit99" });
    if (url.includes("/git/refs/heads")) return json({});
    return json({}, 500);
  };
});
afterEach(() => {
  globalThis.fetch = original;
  delete process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_REPO;
});

test("uma escrita com vários arquivos vira um único commit", async () => {
  const r = await sincronizar({
    ferramenta: "renomear_nota", caminho: "a.md", justificativa: "motivo",
    mudancas: [{ caminho: "a.md", conteudo: "1" }, { caminho: "b.md", conteudo: "2" }, { caminho: "velho.md", remover: true }],
  });
  assert.equal(r.sincronizado, true);
  assert.equal(r.commit, "novocom");
  assert.equal(chamadas.filter((c) => c.url.endsWith("/git/commits")).length, 1);
  const arvore = chamadas.find((c) => c.url.endsWith("/git/trees")).corpo;
  // velho.md não existe no repositório (404): fica fora da árvore
  assert.deepEqual(arvore.tree.map((e) => e.path), ["a.md", "b.md"]);
  assert.match(chamadas.find((c) => c.url.endsWith("/git/commits")).corpo.message, /^mcp\(renomear_nota\): a\.md\n\nmotivo/);
});

test("remoção de arquivo que existe no repositório entra com sha null", async () => {
  await sincronizar({ ferramenta: "apagar_nota", caminho: "existe.md", justificativa: "j", mudancas: [{ caminho: "existe.md", remover: true }] });
  const arvore = chamadas.find((c) => c.url.endsWith("/git/trees")).corpo;
  assert.equal(arvore.tree[0].sha, null);
});

test("falha do GitHub não lança: devolve sincronizado false", async () => {
  globalThis.fetch = async () => new Response("erro", { status: 500 });
  const r = await sincronizar({ ferramenta: "x", caminho: "a.md", justificativa: "j", mudancas: [{ caminho: "a.md", conteudo: "1" }] });
  assert.equal(r.sincronizado, false);
});

test("sem token não tenta a rede", async () => {
  delete process.env.GITHUB_TOKEN;
  const r = await sincronizar({ ferramenta: "x", caminho: "a.md", justificativa: "j", mudancas: [] });
  assert.equal(r.sincronizado, false);
  assert.equal(chamadas.length, 0);
});
