---
description: No Tailwind, grid-cols-2 sem uma regra para tela pequena força duas colunas no celular e estoura a largura
contexto: Evita o layout quebrado só no celular; aplicar em toda grade nova antes de testar em tela estreita
type: nota-recurso
tecnologia: tailwind
projeto_origem: Agenda Pro
data: "2026-04-05"
confianca: comprovado
topics: ["erros-e-correcoes"]
---

# uma grade de uma coluna sem grid-cols-1 estoura a largura no celular

## Sintoma
A tela de escolha de horário funcionava no computador e, no celular, aparecia rolagem horizontal.

## Causa
A grade usava `grid-cols-2 md:grid-cols-4`, e os botões de horário tinham largura mínima maior que meia tela estreita.

## Correção
Começar de uma coluna e crescer: `grid-cols-1 sm:grid-cols-2 md:grid-cols-4`, com `min-w-0` nos filhos.

## Como evitar
Projetar do celular para o desktop (mobile-first) e abrir a tela a 360 px de largura antes de dar por pronta.

---

Relevant Notes:
- [[typescript estrito pega na compilação o erro que antes aparecia na demonstração]] -- mesma filosofia: pegar o erro antes de chegar ao usuário

Topics:
- [[Mapa-Erros-e-Correcoes]]
