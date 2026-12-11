---
description: Ligar strict no TypeScript custa uma tarde de ajustes e evita uma classe inteira de erros de nulo em produção
contexto: Registra por que o modo estrito é regra do projeto; consultar quando alguém propor relaxar o tsconfig
type: nota-recurso
confianca: comprovado
topics: ["estudos"]
---

# typescript estrito pega na compilação o erro que antes aparecia na demonstração

Com `strict: true` e `noUncheckedIndexedAccess`, o compilador recusa acesso a valor possivelmente nulo e a posição de lista que pode não existir. Foi assim que apareceu, ainda no editor, o caso da lista de horários vazia, antes de chegar ao usuário.

---

Relevant Notes:
- [[uma grade de uma coluna sem grid-cols-1 estoura a largura no celular]] -- outro erro que se evita checando antes de chegar ao usuário

Topics:
- [[Mapa-Estudos]]
