import { readFile } from "node:fs/promises";
import path from "node:path";
import { criarResolvedor } from "./links.mjs";
import { extrairLinks, indexavel, parseFrontmatter, scan } from "./vault.mjs";

// Lê o vault inteiro do disco e monta, de uma vez, tudo o que depende de olhar
// as notas em conjunto: o grafo de links, os links quebrados e ambíguos e os
// campos de frontmatter. É barato (centenas de arquivos pequenos) e por isso
// roda a cada escrita em vez de manter o grafo "na mão", que foi o que deixava
// links velhos e backlinks fantasmas no índice.

async function lerEmLotes(vaultDir, caminhos, tamanho = 40) {
  const conteudos = new Map();
  for (let i = 0; i < caminhos.length; i += tamanho) {
    const lote = caminhos.slice(i, i + tamanho);
    const lidos = await Promise.all(
      lote.map((caminho) => readFile(path.join(vaultDir, caminho), "utf8").catch(() => null)),
    );
    lote.forEach((caminho, idx) => {
      if (lidos[idx] !== null) conteudos.set(caminho, lidos[idx]);
    });
  }
  return conteudos;
}

export async function analisarVault(vaultDir) {
  const { notes } = await scan(vaultDir);
  const conteudos = await lerEmLotes(vaultDir, notes);
  const resolver = criarResolvedor(notes);

  const grafo = {};
  for (const caminho of notes) {
    if (indexavel(caminho)) grafo[caminho] = { saida: [], entrada: [] };
  }

  const quebrados = [];
  const ambiguos = [];
  const detalhes = new Map();

  for (const caminho of notes) {
    const markdown = conteudos.get(caminho);
    if (markdown === undefined) continue;
    const { campos, corpo } = parseFrontmatter(markdown);
    const links = extrairLinks(markdown);
    detalhes.set(caminho, { campos, corpo, links: links.length });

    for (const { alvo, relacao } of links) {
      const resolvido = resolver(alvo, caminho);
      if (!resolvido.caminho) {
        const item = { origem: caminho, alvo };
        if (resolvido.motivo === "ambiguo") ambiguos.push({ ...item, candidatos: resolvido.candidatos });
        else quebrados.push(item);
        continue;
      }
      if (resolvido.caminho === caminho) continue;
      // O grafo só tem notas que entram na busca; link para ops/ ou Arquivo/
      // existe (não é quebrado) mas não vira aresta.
      if (!grafo[caminho] || !grafo[resolvido.caminho]) continue;
      grafo[caminho].saida.push({ alvo, relacao, caminho: resolvido.caminho });
      grafo[resolvido.caminho].entrada.push({ origem: caminho, relacao });
    }
  }

  return { notas: notes, conteudos, resolver, grafo, quebrados, ambiguos, detalhes };
}

export async function construirGrafoDoDisco(vaultDir) {
  const { grafo } = await analisarVault(vaultDir);
  return grafo;
}
