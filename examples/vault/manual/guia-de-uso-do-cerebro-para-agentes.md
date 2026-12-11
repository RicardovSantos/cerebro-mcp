---
description: Guia curto para um agente usar este vault: onde ler, onde gravar e o que nunca fazer
contexto: Primeiro arquivo que o servidor manda o agente ler; mantém o comportamento consistente entre conversas
type: manual
---

# Guia de uso do cérebro para agentes

## Ler
1. Comece por `Início.md` e pelo `Mapa-*.md` da pasta do assunto.
2. Use `pensar_no_cerebro` (busca por significado e por palavra exata, já com as notas vizinhas).
3. Abra a nota com `ler_nota` antes de afirmar qualquer coisa: o trecho da busca é isca, a fonte é a nota.
4. Reformule a consulta uma vez antes de concluir que não existe. Se não achar, diga "não há registro".

## Gravar
- Nota nova: título que **afirma algo**, frontmatter com `description` e `contexto` (coisas diferentes), links com uma frase explicando a relação, e entrada no mapa.
- Depois de criar: `sugerir_conexoes`, `conectar_notas`, `adicionar_ao_mapa`.
- Mudança pequena: `editar_trecho` ou `acrescentar_na_nota`.
- Toda escrita leva uma `justificativa` de uma frase.

## Nunca
- Gravar senha, token ou documento pessoal.
- Preencher campos de autorização (`autorizado_por`, `data_autorizacao`, `versao_autorizada`) sem confirmação explícita do dono do vault.
- Tratar teste ou simulação como aprovação.
- Escrever em `ops/`, `Arquivo/` ou `templates/` sem pedido.
