import path from "node:path";
import { normalize } from "./vault.mjs";

// Resolução de [[wiki-links]].
//
// O vault mistura três estilos de link: pelo nome do arquivo ([[nota]]), com
// caminho relativo à nota ([[../Areas/nota]]) e com caminho a partir da raiz
// ([[Areas/nota]]). Antes, só o primeiro era entendido, e quando dois arquivos
// tinham o mesmo nome (17 notas "index.md") o último da varredura ganhava em
// silêncio -- o grafo ligava a nota errada sem avisar.
//
// A ordem aqui é a que um leitor humano usaria:
//   1. com "/": relativo à pasta da nota, depois a partir da raiz;
//   2. pelo nome do arquivo: se for único, é ele; se houver vários, vale o da
//      mesma pasta da nota; senão o link é ambíguo e NÃO é adivinhado.

const semExtensao = (valor) => valor.replace(/\.md$/i, "");

export function criarResolvedor(caminhos) {
  const porCaminho = new Map();
  const porNome = new Map();
  for (const caminho of caminhos) {
    const sem = semExtensao(caminho);
    porCaminho.set(normalize(sem), caminho);
    const nome = normalize(path.posix.basename(sem));
    if (!porNome.has(nome)) porNome.set(nome, []);
    porNome.get(nome).push(caminho);
  }

  function resolver(alvoBruto, origem = "") {
    let alvo = semExtensao(String(alvoBruto || "").trim().replace(/\\+$/, "").trim());
    if (!alvo) return { caminho: null, motivo: "vazio" };
    const pastaOrigem = origem ? path.posix.dirname(origem) : ".";

    if (alvo.includes("/")) {
      const relativo = path.posix.normalize(path.posix.join(pastaOrigem, alvo));
      const raiz = path.posix.normalize(alvo.replace(/^\/+/, ""));
      for (const [tentativa, via] of [[relativo, "relativo"], [raiz, "raiz"]]) {
        if (tentativa.startsWith("..")) continue;
        const achado = porCaminho.get(normalize(tentativa));
        if (achado) return { caminho: achado, via };
      }
      // O caminho não existe: cai para o nome do arquivo, como o Obsidian faz.
      alvo = path.posix.basename(alvo);
    }

    const lista = porNome.get(normalize(alvo)) || [];
    if (lista.length === 1) return { caminho: lista[0], via: "nome" };
    if (lista.length > 1) {
      const daMesmaPasta = lista.filter((c) => path.posix.dirname(c) === pastaOrigem);
      if (daMesmaPasta.length === 1) return { caminho: daMesmaPasta[0], via: "nome" };
      return { caminho: null, motivo: "ambiguo", candidatos: lista };
    }
    return { caminho: null, motivo: "inexistente" };
  }

  resolver.nomeRepetido = (nome) => (porNome.get(normalize(nome)) || []).length > 1;
  resolver.caminhosComNome = (nome) => [...(porNome.get(normalize(nome)) || [])];
  return resolver;
}

// Um [[link]] por inteiro, com as partes separadas para poder reescrever só o
// alvo e preservar âncora e alias (inclusive o pipe escapado das tabelas).
const LINK_COMPLETO = /\[\[([^\]\n]+?)\]\]/g;

export function dividirLink(interno) {
  const matchAlias = interno.match(/^(.*?)(\\?\|.*)$/s);
  const antesDoAlias = matchAlias ? matchAlias[1] : interno;
  const sufixoAlias = matchAlias ? matchAlias[2] : "";
  const idxAncora = antesDoAlias.indexOf("#");
  const alvo = idxAncora >= 0 ? antesDoAlias.slice(0, idxAncora) : antesDoAlias;
  const ancora = idxAncora >= 0 ? antesDoAlias.slice(idxAncora) : "";
  return { alvo, ancora, sufixoAlias };
}

// Percorre os links de um texto; `trocar({alvo, ancora, sufixoAlias, interno})`
// devolve o novo texto do alvo (string) ou null para manter o link como está.
export function reescreverLinks(texto, trocar) {
  let mudou = 0;
  const novo = texto.replace(LINK_COMPLETO, (inteiro, interno) => {
    const partes = dividirLink(interno);
    const resultado = trocar({ ...partes, interno, inteiro });
    if (resultado === null || resultado === undefined) return inteiro;
    if (typeof resultado === "object") {
      mudou += 1;
      return resultado.texto;
    }
    mudou += 1;
    return `[[${resultado}${partes.ancora}${partes.sufixoAlias}]]`;
  });
  return { texto: novo, mudou };
}

// Como escrever um link para `destino` a partir de `origem`, no mesmo estilo
// em que o link antigo estava (`via`). Nome puro só quando o nome é único.
export function linkPara(destino, origem, via, resolver) {
  const nome = path.posix.basename(semExtensao(destino));
  if (via === "nome" || !via) {
    if (!resolver || !resolver.nomeRepetido(nome)) return nome;
    return semExtensao(destino);
  }
  if (via === "relativo") {
    const rel = path.posix.relative(path.posix.dirname(origem), semExtensao(destino));
    // Sem "/" o link viraria um nome puro; se o nome se repete, vai pela raiz.
    if (!rel.includes("/") && resolver && resolver.nomeRepetido(nome)) return semExtensao(destino);
    return rel;
  }
  return semExtensao(destino);
}
