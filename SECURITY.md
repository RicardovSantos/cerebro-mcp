# Segurança

## Modelo de ameaça (resumo)

O servidor dá leitura **e escrita** num vault de notas pessoais. O que ele protege:

| Risco | Defesa |
|---|---|
| Acesso sem credencial | `MCP_TOKEN` obrigatório; sem ele o servidor **recusa subir**. Comparação em tempo constante (`timingSafeEqual`) |
| Token vazando em log | Só o cabeçalho `Authorization: Bearer` autentica; token na URL **não** é aceito |
| Servidor local exposto sem querer | Modo sem token (`MCP_ALLOW_NO_AUTH=1`) escuta só em `127.0.0.1` e só aceita `Host` de loopback |
| Agente gravar segredo em nota | Texto que parece credencial só grava com `confirmado: true` |
| Agente alterar áreas sensíveis | `ops/`, `Arquivo/`, `templates/`, raiz e pasta nova de primeiro nível exigem `confirmado: true` |
| Agente "aprovar" sozinho | Campos de autorização humana só gravam com `confirmado: true` **e** `autorizacao_via`; status `aprovada` exige os três campos |
| Escrita irreversível por engano | `simular: true` mostra o efeito; `arquivar_nota` é reversível; toda escrita leva justificativa e fica em `ops/escritas/` |
| Estado do vault exposto | `/health` público devolve só `{"status":"ok"}`; contagens exigem o token |
| Container com privilégio demais | A imagem roda como usuário `node`, não como root |

## O que **não** está coberto

- O servidor não faz TLS: coloque um proxy reverso com HTTPS na frente.
- Não há limite de requisições embutido: use o do proxy.
- O token é um segredo compartilhado único, sem papéis nem rotação automática. Para trocar, mude `MCP_TOKEN` e reinicie.
- Conteúdo de notas é tratado como dado, mas um agente pode ser induzido por texto malicioso dentro de uma nota. A trava de autorização limita o estrago; não elimina o risco.

## Boas práticas ao usar

1. Gere o token com `openssl rand -hex 32` e guarde-o no painel de segredos, nunca no repositório.
2. Use um repositório **privado** para o backup do vault e um PAT *fine-grained* de um repositório só.
3. Rode `gitleaks detect` antes de publicar qualquer fork.

## Reportar uma vulnerabilidade

Abra uma *security advisory* privada em **Security → Report a vulnerability** neste repositório. Não abra issue pública com detalhes de exploração.
