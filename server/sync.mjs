// Ponte entre o vault do servidor e o repositório no GitHub.
//
// O vault do servidor mora num volume persistente, não num clone git. O
// GitHub é o backup e o histórico: cada escrita confirmada vira UM commit em
// main, feito pela Git Data API (árvore + commit + atualização da referência).
// Antes eram vários commits por operação (um PUT por arquivo, mais o registro
// de escritas inteiro reenviado a cada vez).
//
// Falha aqui nunca desfaz a escrita: a nota já está no volume. Rede fora do ar
// vira aviso no retorno (sincronizado: false), não perda de dado.

const API = "https://api.github.com";

const config = () => ({
  token: process.env.GITHUB_TOKEN || "",
  repo: process.env.GITHUB_REPO || "",
  branch: process.env.GITHUB_BRANCH || "main",
  autor: process.env.GITHUB_AUTOR || "MCP Cérebro MCP",
  email: process.env.GITHUB_EMAIL || "mcp@cerebro.local",
});

export const sincronizacaoAtiva = () => {
  const { token, repo } = config();
  return Boolean(token && repo);
};

async function chamar(cfg, caminhoApi, { permitir404 = false, ...opcoes } = {}) {
  const resposta = await fetch(`${API}${caminhoApi}`, {
    ...opcoes,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opcoes.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (resposta.status === 404 && permitir404) return null;
  if (!resposta.ok) {
    const detalhe = await resposta.text().catch(() => "");
    const erro = new Error(`GitHub ${resposta.status}: ${detalhe.slice(0, 200)}`);
    erro.status = resposta.status;
    throw erro;
  }
  return resposta.json();
}

const post = (cfg, url, corpo) => chamar(cfg, url, { method: "POST", body: JSON.stringify(corpo) });

async function existeNoRepositorio(cfg, caminho) {
  const url = `/repos/${cfg.repo}/contents/${encodeURI(caminho)}?ref=${encodeURIComponent(cfg.branch)}`;
  return Boolean(await chamar(cfg, url, { permitir404: true }));
}

// Um commit com todas as mudanças. Se a referência andou desde a leitura
// (alguém fez push no meio), refaz a partir do novo topo: até 3 tentativas.
async function commitUnico(cfg, { mensagem, mudancas }) {
  const entradas = [];
  for (const mudanca of mudancas) {
    if (mudanca.remover) {
      // Remover o que já não existe no repositório faz a API recusar a árvore.
      if (await existeNoRepositorio(cfg, mudanca.caminho)) {
        entradas.push({ path: mudanca.caminho, mode: "100644", type: "blob", sha: null });
      }
    } else {
      entradas.push({ path: mudanca.caminho, mode: "100644", type: "blob", content: mudanca.conteudo });
    }
  }
  if (entradas.length === 0) return { commit: null, arquivos: 0 };

  let ultimoErro = null;
  for (let tentativa = 0; tentativa < 3; tentativa += 1) {
    try {
      const ref = await chamar(cfg, `/repos/${cfg.repo}/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
      const topo = ref.object.sha;
      const commitTopo = await chamar(cfg, `/repos/${cfg.repo}/git/commits/${topo}`);
      const arvore = await post(cfg, `/repos/${cfg.repo}/git/trees`, {
        base_tree: commitTopo.tree.sha,
        tree: entradas,
      });
      const assinatura = { name: cfg.autor, email: cfg.email };
      const novo = await post(cfg, `/repos/${cfg.repo}/git/commits`, {
        message: mensagem,
        tree: arvore.sha,
        parents: [topo],
        author: assinatura,
        committer: assinatura,
      });
      await chamar(cfg, `/repos/${cfg.repo}/git/refs/heads/${encodeURIComponent(cfg.branch)}`, {
        method: "PATCH",
        body: JSON.stringify({ sha: novo.sha, force: false }),
      });
      return { commit: novo.sha.slice(0, 7), arquivos: entradas.length };
    } catch (erro) {
      ultimoErro = erro;
      // 422 no PATCH = a referência andou (não é fast-forward): tenta de novo.
      if (erro.status !== 422 && erro.status !== 409) break;
    }
  }
  throw ultimoErro;
}

export async function sincronizar({ ferramenta, caminho, justificativa, mudancas }) {
  if (!sincronizacaoAtiva()) {
    return { sincronizado: false, motivo: "GITHUB_TOKEN/GITHUB_REPO não configurados" };
  }
  const cfg = config();
  const mensagem = `mcp(${ferramenta}): ${caminho}\n\n${justificativa}`;
  try {
    const { commit, arquivos } = await commitUnico(cfg, { mensagem, mudancas });
    return { sincronizado: true, branch: cfg.branch, commit, arquivos };
  } catch (erro) {
    return { sincronizado: false, motivo: erro.message };
  }
}
