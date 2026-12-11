// Reconstrução manual do índice, fora do servidor (o servidor também expõe a
// ferramenta reconstruir_indice). Uso: node build-index.mjs [nenhum|faltantes|todos]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconstruirIndice } from "./semantic.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const VAULT_DIR = path.resolve(process.env.VAULT_DIR || path.join(here, "..", "Vault"));
const modo = process.argv[2] || "todos";

reconstruirIndice(VAULT_DIR, {
  embeddings: modo,
  aoProgredir: ({ feito, total }) => {
    if (feito % 20 === 0 || feito === total) console.error(`[build-index] vetor ${feito}/${total}`);
  },
})
  .then((r) => console.error("[build-index] pronto:", JSON.stringify(r)))
  .catch((erro) => {
    console.error("[build-index] falhou:", erro);
    process.exit(1);
  });
