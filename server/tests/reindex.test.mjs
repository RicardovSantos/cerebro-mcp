import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// semantic.mjs le INDEX_DIR uma unica vez, no import do modulo — por isso o
// env var e as pastas sao preparados antes de qualquer import dinamico, e os
// dois testes deste arquivo compartilham o mesmo indexDir/vault em vez de um
// beforeEach por teste, que reimportaria um modulo ja cacheado com o path
// antigo.
let vault;
let indexDir;
let criarNota;
let arquivarNota;
let carregarBm25;

before(async () => {
  vault = await mkdtemp(path.join(tmpdir(), "reindex-vault-"));
  indexDir = await mkdtemp(path.join(tmpdir(), "reindex-index-"));
  process.env.INDEX_DIR = indexDir;
  await mkdir(path.join(vault, "Projetos"), { recursive: true });
  await writeFile(path.join(indexDir, "embeddings.json"), "[]", "utf8");
  await writeFile(path.join(indexDir, "bm25.json"), JSON.stringify({ docs: [], df: {}, avgdl: 0, n: 0 }), "utf8");
  await writeFile(path.join(indexDir, "grafo.json"), "{}", "utf8");

  ({ criarNota, arquivarNota } = await import("../escrita.mjs"));
  ({ carregarBm25 } = await import("../semantic.mjs"));
});

after(async () => {
  delete process.env.INDEX_DIR;
  await rm(vault, { recursive: true, force: true });
  await rm(indexDir, { recursive: true, force: true });
});

test("nota criada fica encontrável sem rebuild manual", async () => {
  await criarNota(vault, {
    caminho: "Projetos/recem-nascida.md",
    conteudo: `---
description: "Uma afirmação sobre pullback no WIN"
---

# recem nascida

corpo`,
    justificativa: "teste de reindexação",
    confirmado: true,
  });
  const indice = await carregarBm25();
  assert.ok(indice.docs.some((doc) => doc.caminho === "Projetos/recem-nascida.md"));
  assert.ok(indice.df["pullback"] >= 1, "o termo da description deve entrar no índice");
});

test("nota arquivada sai do índice", async () => {
  await criarNota(vault, {
    caminho: "Projetos/temporaria.md",
    conteudo: `---
description: "some depois"
---

# temporaria`,
    justificativa: "criar",
    confirmado: true,
  });
  await arquivarNota(vault, {
    caminho: "Projetos/temporaria.md",
    justificativa: "arquivar",
    confirmado: true,
  });
  const indice = await carregarBm25();
  assert.ok(!indice.docs.some((doc) => doc.caminho === "Projetos/temporaria.md"));
});
