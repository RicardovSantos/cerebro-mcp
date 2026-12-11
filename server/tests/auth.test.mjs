import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(here, "..", "server.mjs");
const PORT = 34591;
const base = `http://127.0.0.1:${PORT}`;
const TOKEN = "token-de-teste-com-tamanho-suficiente";

let vaultDir;
let indexDir;
let servidor;

const ambiente = (extra) => ({
  ...process.env,
  VAULT_DIR: vaultDir,
  INDEX_DIR: indexDir,
  PORT: String(PORT),
  MCP_TOKEN: "",
  MCP_ALLOW_NO_AUTH: "",
  CEREBRO_MODELOS_FALSOS: "1",
  ...extra,
});

const initialize = (headers = {}) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "1" } },
    }),
  });

before(async () => {
  vaultDir = await mkdtemp(path.join(tmpdir(), "auth-vault-"));
  indexDir = await mkdtemp(path.join(tmpdir(), "auth-index-"));
});

after(async () => {
  servidor?.kill();
  await rm(vaultDir, { recursive: true, force: true });
  await rm(indexDir, { recursive: true, force: true });
});

test("sem MCP_TOKEN e sem opt-in o servidor recusa subir", async () => {
  const filho = spawn(process.execPath, [serverPath], { env: ambiente({}), stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  filho.stderr.on("data", (parte) => { stderr += parte; });
  const codigo = await new Promise((resolve) => filho.on("exit", resolve));
  assert.equal(codigo, 1);
  assert.match(stderr, /recusando subir sem autenticação/);
});

test("com token: 401 sem credencial, 401 com token errado e na URL, 200 com Bearer correto", async () => {
  servidor = spawn(process.execPath, [serverPath], { env: ambiente({ MCP_TOKEN: TOKEN }), stdio: ["ignore", "ignore", "pipe"] });
  for (let i = 0; i < 60; i += 1) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch { /* subindo */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal((await initialize()).status, 401);
  assert.equal((await initialize({ authorization: "Bearer errado" })).status, 401);
  const naUrl = await fetch(`${base}/mcp?token=${TOKEN}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(naUrl.status, 401, "token na URL não pode mais autenticar");
  assert.equal((await initialize({ authorization: `Bearer ${TOKEN}` })).status, 200);
});

test("/health público não revela contagens do vault", async () => {
  const corpo = await (await fetch(`${base}/health`)).json();
  assert.deepEqual(corpo, { status: "ok" });
  const completo = await (await fetch(`${base}/health`, { headers: { authorization: `Bearer ${TOKEN}` } })).json();
  assert.ok(completo.vault && completo.indice);
});
