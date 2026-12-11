import path from "node:path";
import { extrairLinks, parseFrontmatter } from "./vault.mjs";
import { MAX_EMBED_CHARS } from "./semantic.mjs";

function titulo(caminho, corpo) {
  const h1 = corpo.match(/^#\s+(.+)$/m);
  if (h1) return h1[1].trim();
  return path.basename(caminho, ".md");
}

// Contextual retrieval: o vetor passa a ser dominado pela afirmacao da nota e
// pelo motivo de ela existir, nao pela prosa do corpo. O corpo entra por
// ultimo, e e ele que perde espaco quando o texto excede o teto.
export function textoContextualizado(caminho, markdown) {
  const { campos, corpo } = parseFrontmatter(markdown);
  const partes = [titulo(caminho, corpo)];

  if (campos.description) partes.push(campos.description);
  if (campos.contexto) partes.push(`Por que importa: ${campos.contexto}`);
  if (campos.alternativas) partes.push(`Alternativas descartadas: ${campos.alternativas}`);
  if (campos.implicacoes) partes.push(`Decorre disso: ${campos.implicacoes}`);

  const links = extrairLinks(corpo);
  if (links.length > 0) {
    const descritos = links.map(({ alvo, relacao }) => (relacao ? `${alvo} (${relacao})` : alvo));
    partes.push(`Ligado a: ${descritos.join("; ")}`);
  }

  const cabecalho = partes.join("\n");
  const corpoLimpo = corpo.replace(/^#\s+.+$/m, "").replace(/\s+/g, " ").trim();
  const espacoRestante = MAX_EMBED_CHARS - cabecalho.length - 2;
  if (espacoRestante <= 0) return cabecalho.slice(0, MAX_EMBED_CHARS);
  return `${cabecalho}\n\n${corpoLimpo.slice(0, espacoRestante)}`;
}
