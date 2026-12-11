import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export const IGNORED_DIRS = new Set([".git", ".obsidian", ".trash", "node_modules"]);

export function normalize(value) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR");
}

export function cleanMarkdown(markdown) {
  return markdown
    .replace(/^---\s*\n[\s\S]*?\n---\s*(?:\n|$)/, "")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target)
    .trim();
}

export async function scan(vaultDir, relativeDir = "") {
  const absolute = path.join(vaultDir, relativeDir);
  let entries;
  try {
    entries = await readdir(absolute, { withFileTypes: true });
  } catch {
    return { folders: [], notes: [] };
  }
  const folders = [];
  const notes = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) continue;
    const relativePath = path.posix.join(relativeDir.replace(/\\/g, "/"), entry.name);
    if (entry.isDirectory()) {
      folders.push(relativePath);
      const nested = await scan(vaultDir, relativePath);
      folders.push(...nested.folders);
      notes.push(...nested.notes);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
      notes.push(relativePath);
    }
  }
  return { folders, notes };
}

// Arquivo/ sai do índice de busca: nota arquivada é nota inativa, e uma
// reconstrução do índice não pode ressuscitar o que arquivar_nota tirou.
export const INDEXAVEL_EXCLUIDO = new Set(["ops", "manual", "templates", "Arquivo"]);

// Zonas em que a escrita pede confirmação explícita (confirmado:true), como
// diz o AGENTS.md: "Nunca toque ops/, Arquivo/, templates/ salvo pedido explícito".
export const ZONAS_PROTEGIDAS = new Set(["ops", "Arquivo", "templates"]);

export function primeiroSegmento(relativePath) {
  return relativePath.replace(/\\/g, "/").replace(/^\/+/, "").split("/")[0];
}

export function emZonaProtegida(relativePath) {
  const rel = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  // Nota solta na raiz (Início.md) é a porta de entrada do vault: também protegida.
  if (!rel.includes("/")) return true;
  return ZONAS_PROTEGIDAS.has(primeiroSegmento(rel));
}

export function indexavel(relativePath) {
  const primeiro = relativePath.replace(/\\/g, "/").split("/")[0];
  return !INDEXAVEL_EXCLUIDO.has(primeiro);
}

function desaspar(valor) {
  return valor.replace(/^["'](.*)["']$/, "$1");
}

// Parser deliberadamente pequeno: cobre o subconjunto de YAML que os templates
// deste vault usam (escalar, lista inline, lista por hifen). Um parser completo
// seria dependencia nova por nada.
export function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!match) return { campos: {}, corpo: markdown };

  const campos = {};
  const linhas = match[1].split("\n");
  let chaveAtual = null;

  for (const linha of linhas) {
    const itemLista = linha.match(/^\s+-\s+(.*)$/);
    if (itemLista && chaveAtual) {
      if (!Array.isArray(campos[chaveAtual])) campos[chaveAtual] = [];
      campos[chaveAtual].push(desaspar(itemLista[1]));
      continue;
    }
    const par = linha.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!par) continue;
    const [, chave, bruto] = par;
    chaveAtual = chave;
    const valor = bruto.trim();
    if (valor === "") {
      campos[chave] = "";
    } else if (valor.startsWith("[") && valor.endsWith("]")) {
      const interno = valor.slice(1, -1).trim();
      campos[chave] = interno === "" ? [] : interno.split(",").map((item) => desaspar(item.trim()));
    } else {
      campos[chave] = desaspar(valor);
    }
  }
  return { campos, corpo: markdown.slice(match[0].length) };
}

const LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g;

export function extrairLinks(markdown) {
  const links = [];
  for (const linha of markdown.split("\n")) {
    LINK_RE.lastIndex = 0;
    let match;
    while ((match = LINK_RE.exec(linha)) !== null) {
      // Em tabelas Markdown o pipe do alias vem escapado ([[nota\\|alias]]).
      const alvo = match[1].trim().replace(/\\+$/, "").trim();
      const depois = linha.slice(match.index + match[0].length);
      const relacao = depois.match(/^\s*(?:--|—|-)\s*(.+)$/);
      links.push({ alvo, relacao: relacao ? relacao[1].trim() : "" });
    }
  }
  return links;
}

export async function readNote(vaultDir, relativePath) {
  const cleaned = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const absolute = path.resolve(vaultDir, cleaned);
  if (!absolute.startsWith(`${vaultDir}${path.sep}`) || !absolute.toLowerCase().endsWith(".md")) return null;
  try {
    const info = await stat(absolute);
    if (!info.isFile()) return null;
    return await readFile(absolute, "utf8");
  } catch {
    return null;
  }
}
