import { stat } from "node:fs/promises";
import path from "node:path";
import { buscarBm25 } from "./bm25.mjs";
import { fundirRrf } from "./busca.mjs";
import { analisarVault } from "./grafo.mjs";
import { carregarBm25, cosineSimilarity, loadEmbeddings } from "./semantic.mjs";
import { indexavel, normalize } from "./vault.mjs";

// Ferramentas de organização: olham o vault em conjunto e dizem onde falta
// conexão ou onde algo está torto. Só leem; quem escreve é escrita.mjs.

const semExt = (valor) => valor.replace(/\.md$/i, "");
const nomeDe = (caminho) => path.posix.basename(semExt(caminho));
const LIMITE_LISTA = 25;

const ehMapa = (campos) => String(campos?.type || "").toLowerCase() === "moc";

// Registros históricos: logs de escrita, sessões, planos, specs e lotes
// arquivados citam notas pelo nome que tinham na época e mostram exemplos de
// sintaxe ([[nota]], [[alvo]]). Link quebrado ali não é algo a consertar --
// reescrever o histórico apagaria o que ele registra. Eles saem da lista e
// das pendências e aparecem só como contagem, para não esconder os quebrados
// de verdade nas notas de conteúdo.
export const PASTAS_HISTORICO = ["ops/escritas/", "ops/sessions/", "ops/plans/", "ops/specs/", "ops/queue/archive/"];
export const ehHistorico = (caminho) => PASTAS_HISTORICO.some((p) => caminho.replace(/\\/g, "/").startsWith(p));

// O mapa da Entrada vive lá de propósito e não é material esperando triagem.
const ehMapaDaEntrada = (caminho, campos) => ehMapa(campos) || /(^|\/)(index|Mapa-[^/]*)\.md$/i.test(caminho);

// Mapa mais provável para uma nota: o mapa que já liga ao maior número de
// vizinhas dela (as que ela cita ou que a citam), ou o da mesma pasta.
function mapaSugerido(caminho, analise, vizinhas) {
  const { grafo, detalhes } = analise;
  const mapas = analise.notas.filter((n) => indexavel(n) && ehMapa(detalhes.get(n)?.campos));
  const pontos = new Map();
  for (const mapa of mapas) {
    if (mapa === caminho) continue;
    const alvos = new Set((grafo[mapa]?.saida || []).map((l) => l.caminho));
    let p = 0;
    for (const v of vizinhas) if (alvos.has(v)) p += 1;
    if (path.posix.dirname(mapa) === path.posix.dirname(caminho)) p += 0.5;
    if (p > 0) pontos.set(mapa, p);
  }
  const melhor = [...pontos.entries()].sort((a, b) => b[1] - a[1])[0];
  return melhor ? melhor[0] : null;
}

export async function sugerirConexoes(vault, caminho, limite = 8) {
  const analise = await analisarVault(vault);
  if (!analise.conteudos.has(caminho)) throw new Error(`Nota não encontrada: ${caminho}`);
  const no = analise.grafo[caminho];
  if (!no) throw new Error(`${caminho} fica fora do índice (ops/, Arquivo/, templates/, manual/): sem sugestões`);

  const [embeddings, bm25] = await Promise.all([loadEmbeddings(), carregarBm25()]);
  const propria = embeddings.find((e) => e.caminho === caminho);
  const jaLigadas = new Set([caminho, ...no.saida.map((l) => l.caminho), ...no.entrada.map((l) => l.origem)]);

  const porVetor = propria
    ? embeddings
        .filter((e) => e.caminho !== caminho)
        .map((e) => ({ caminho: e.caminho, score: cosineSimilarity(propria.vetor, e.vetor) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 40)
    : [];

  const { campos, corpo } = analise.detalhes.get(caminho);
  const consulta = [campos.description, campos.contexto, corpo.slice(0, 600)].filter(Boolean).join(" ");
  const porTexto = buscarBm25(bm25, consulta, 40).filter((r) => r.caminho !== caminho);

  const fundido = fundirRrf([porVetor, porTexto]);
  const vistos = new Map(porVetor.map((r) => [r.caminho, r.score]));
  const candidatas = fundido.filter((c) => !jaLigadas.has(c.caminho) && indexavel(c.caminho));

  const vizinhasAtuais = [...jaLigadas].filter((c) => c !== caminho);
  const sugestoes = candidatas.slice(0, limite).map(({ caminho: alvo }) => {
    const d = analise.detalhes.get(alvo);
    return {
      nota: alvo,
      link: `[[${analise.resolver.nomeRepetido(nomeDe(alvo)) ? semExt(alvo) : nomeDe(alvo)}]]`,
      descricao: d?.campos?.description || null,
      eh_mapa: ehMapa(d?.campos),
      similaridade: vistos.has(alvo) ? Number(vistos.get(alvo).toFixed(3)) : null,
    };
  });

  const mapa = mapaSugerido(caminho, analise, vizinhasAtuais);
  const noMapa = analise.notas.some((n) => ehMapa(analise.detalhes.get(n)?.campos)
    && (analise.grafo[n]?.saida || []).some((l) => l.caminho === caminho));

  return {
    nota: caminho,
    ja_liga_para: no.saida.length,
    citada_por: no.entrada.length,
    esta_em_algum_mapa: noMapa,
    mapa_sugerido: noMapa ? null : mapa,
    sugestoes,
    como_usar: "Leia as candidatas que fizerem sentido e ligue com conectar_notas, escrevendo a relação com suas palavras (por que se ligam). Se não estiver em mapa, use adicionar_ao_mapa.",
  };
}

const limitar = (lista) => ({ total: lista.length, itens: lista.slice(0, LIMITE_LISTA), ...(lista.length > LIMITE_LISTA ? { omitidos: lista.length - LIMITE_LISTA } : {}) });

export async function saudeDoCerebro(vault) {
  const analise = await analisarVault(vault);
  const { notas, grafo, detalhes, resolver } = analise;
  const indexaveis = notas.filter(indexavel);

  const quebradosEmHistorico = analise.quebrados.filter((q) => ehHistorico(q.origem));
  const quebrados = analise.quebrados.filter((q) => !ehHistorico(q.origem)).map((q) => {
    // Palpite: mesmo nome sem diferença de separador, ou o index da pasta
    // quando o link aponta para a pasta ([[../Minha-Pasta]]).
    const alvoN = normalize(path.posix.basename(q.alvo)).replace(/[-_ ]+/g, "");
    const parecidas = indexaveis.filter((n) => {
      const nome = normalize(nomeDe(n)).replace(/[-_ ]+/g, "");
      if (nome === alvoN) return true;
      return nomeDe(n) === "index" && normalize(path.posix.basename(path.posix.dirname(n))).replace(/[-_ ]+/g, "") === alvoN;
    }).slice(0, 3);
    return { em: q.origem, link: q.alvo, talvez: parecidas };
  });
  const porAlvo = new Map();
  for (const q of quebrados) porAlvo.set(q.link, (porAlvo.get(q.link) || 0) + 1);
  const quebradosAgrupados = [...porAlvo.entries()].sort((a, b) => b[1] - a[1]).map(([link, vezes]) => ({
    link, vezes, exemplo: quebrados.find((q) => q.link === link),
  }));

  const orfas = indexaveis.filter((n) => {
    const no = grafo[n];
    const campos = detalhes.get(n)?.campos;
    return no && no.entrada.length === 0 && no.saida.length === 0 && !ehMapa(campos);
  });
  const semDescricao = indexaveis.filter((n) => !detalhes.get(n)?.campos?.description);
  const semContexto = indexaveis.filter((n) => {
    const c = detalhes.get(n)?.campos;
    return c?.description && !c?.contexto && !ehMapa(c);
  });

  const repetidos = [];
  const vistos = new Set();
  for (const n of notas) {
    const nome = nomeDe(n);
    const chave = normalize(nome);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    if (resolver.nomeRepetido(nome)) repetidos.push({ nome, caminhos: resolver.caminhosComNome(nome) });
  }

  const entradaParada = [];
  const agora = Date.now();
  for (const n of notas.filter((x) => x.startsWith("Entrada/") && !ehMapaDaEntrada(x, detalhes.get(x)?.campos))) {
    const info = await stat(path.join(vault, n)).catch(() => null);
    if (!info) continue;
    const dias = Math.floor((agora - info.mtimeMs) / 86400000);
    if (dias > 3) entradaParada.push({ nota: n, dias });
  }

  const mapasGrandes = indexaveis
    .filter((n) => ehMapa(detalhes.get(n)?.campos))
    .map((n) => ({ mapa: n, notas: grafo[n]?.saida.length || 0 }))
    .filter((m) => m.notas > 40);

  const problemas = quebrados.length + analise.ambiguos.length + repetidos.length + orfas.length + semDescricao.length + entradaParada.length;
  return {
    resumo: {
      notas: notas.length,
      indexadas: indexaveis.length,
      links_quebrados: quebrados.length,
      links_quebrados_em_historico: quebradosEmHistorico.length,
      links_ambiguos: analise.ambiguos.length,
      notas_orfas: orfas.length,
      sem_description: semDescricao.length,
      sem_contexto: semContexto.length,
      nomes_repetidos: repetidos.length,
      entrada_parada: entradaParada.length,
      mapas_grandes: mapasGrandes.length,
      pendencias_no_total: problemas,
    },
    links_quebrados: limitar(quebradosAgrupados),
    historico_fora_da_lista: {
      pastas: PASTAS_HISTORICO,
      links_quebrados: quebradosEmHistorico.length,
      por_que: "Logs, sessões, planos, specs e lotes arquivados citam notas pelo nome antigo e mostram exemplos de sintaxe; não são consertados para não reescrever o histórico.",
    },
    links_ambiguos: limitar(analise.ambiguos),
    nomes_repetidos: limitar(repetidos),
    notas_orfas: limitar(orfas),
    sem_description: limitar(semDescricao),
    sem_contexto: limitar(semContexto),
    entrada_parada_ha_mais_de_3_dias: limitar(entradaParada),
    mapas_com_mais_de_40_notas: mapasGrandes,
  };
}
