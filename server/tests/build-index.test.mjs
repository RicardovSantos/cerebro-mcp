import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { after, before, test } from "node:test";

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const buildPath = path.join(here, "..", "build-index.mjs");

let vaultDir;
let indexDir;

before(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "build-vault-"));
  indexDir = await mkdtemp(path.join(tmpdir(), "build-index-"));
  const arquivos = {
    "Projetos/alfa.md": `---
description: "Alfa decide usar Mercado Pago"
contexto: "Define o provedor de pagamento"
---

# alfa

Relevant Notes:
- [[beta]] -- fundamenta a decisão de alfa
`,
    "Projetos/beta.md": `---
description: "Beta descreve webhooks idempotentes"
---

# beta

corpo de beta`,
    "ops/sessions/ruido.md": `---
description: "Registro de encerramento de sessão"
---

# sessão encerrada

marcador vazio`,
    "manual/manual.md": `---
description: "Manual do sistema"
---

# manual

texto de navegação`,
  };
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const abs = path.join(vaultDir, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, conteudo, "utf8");
  }
  await run(process.execPath, [buildPath], {
    env: { ...process.env, VAULT_DIR: vaultDir, INDEX_DIR: indexDir, QMD_FORCE_CPU: "1" },
    timeout: 300000,
  });
});

after(async () => {
  await rm(vaultDir, { recursive: true, force: true });
  await rm(indexDir, { recursive: true, force: true });
});

test("embeddings contêm só notas indexáveis", async () => {
  const items = JSON.parse(await readFile(path.join(indexDir, "embeddings.json"), "utf8"));
  const caminhos = items.map((item) => item.caminho).sort();
  assert.deepEqual(caminhos, ["Projetos/alfa.md", "Projetos/beta.md"]);
});

test("cada embedding tem vetor não vazio", async () => {
  const items = JSON.parse(await readFile(path.join(indexDir, "embeddings.json"), "utf8"));
  for (const item of items) {
    assert.ok(Array.isArray(item.vetor) && item.vetor.length > 0);
  }
});

test("índice BM25 exclui ops e manual e tem estatísticas", async () => {
  const indice = JSON.parse(await readFile(path.join(indexDir, "bm25.json"), "utf8"));
  assert.equal(indice.n, 2);
  assert.ok(indice.avgdl > 0);
  assert.ok(indice.df["mercado"] >= 1, "a description deve entrar no índice léxico");
  assert.ok(!indice.docs.some((doc) => doc.caminho.startsWith("ops/")));
});

test("grafo registra saída e entrada", async () => {
  const grafo = JSON.parse(await readFile(path.join(indexDir, "grafo.json"), "utf8"));
  assert.equal(grafo["Projetos/alfa.md"].saida[0].alvo, "beta");
  assert.equal(grafo["Projetos/alfa.md"].saida[0].relacao, "fundamenta a decisão de alfa");
  assert.equal(grafo["Projetos/beta.md"].entrada[0].origem, "Projetos/alfa.md");
  assert.equal(grafo["Projetos/beta.md"].entrada[0].relacao, "fundamenta a decisão de alfa");
});
