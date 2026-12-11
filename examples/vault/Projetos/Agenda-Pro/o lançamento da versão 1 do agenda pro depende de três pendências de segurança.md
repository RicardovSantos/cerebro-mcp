---
description: Antes de abrir o Agenda Pro para clientes reais faltam limite de requisições, rotação de segredo e revisão de logs
contexto: Checklist vivo do lançamento da v1; decide a data de abertura e deve ser atualizado a cada pendência fechada
type: nota-projeto
status: em-andamento
data: "2026-04-02"
topics: ["agenda-pro"]
---

# o lançamento da versão 1 do agenda pro depende de três pendências de segurança

## Pendências
- [ ] **Limite de requisições** por IP e por token no login e na criação de reserva
- [ ] **Rotação do segredo do JWT** com janela de convivência entre a chave antiga e a nova
- [ ] **Revisão dos logs**: confirmar que e-mail e telefone do cliente não são gravados em texto puro

## Já resolvido
- [x] Senhas com argon2id e política de expiração do refresh token
- [x] Variáveis de ambiente fora do repositório, com `.env.example` documentado

## Critério para abrir
As três pendências fechadas e um teste de carga simples (50 reservas por segundo por 2 minutos) sem erro 5xx.

---

Relevant Notes:
- [[a api de agendamento usa postgres porque o conflito de horário precisa de transação]] -- o teste de carga usa o cenário de concorrência definido nessa decisão
- [[a estratégia de rollout gradual da versão 2 é só uma hipótese até haver autorização]] -- o lançamento da v2 só é discutido depois que a v1 estiver aberta

Topics:
- [[Mapa-Agenda-Pro]]
