# Bot de cadastro de amostras - Solo & Cia

Este MVP lê a planilha de entrada, monta uma lista de operações e abre o navegador em `https://sistema.soloecia.com.br/pedido`.

O bot automatiza somente os campos de **Dados do Pedido** e clica em **Adicionar**. Ele não clica em **Salvar**; o técnico revisa a lista no sistema e salva manualmente.

## Arquivos

- `run_bot.ps1`: comando principal.
- `preparar_amostras.py`: lê a planilha e gera a prévia.
- `bot_pedido.js`: preenche a tela no navegador.
- `config.exemplo.json`: seletores opcionais, caso algum campo não seja encontrado automaticamente.
- `amostras_preparadas.csv`: prévia gerada ao rodar.
- `amostras_preparadas.json`: dados usados pelo bot.

## Como rodar

Modo mais amigável, com tela local:

```powershell
.\abrir_painel.cmd
```

Isso abre `http://127.0.0.1:17890`. Pela tela você pode carregar abas, gerar prévia, abrir o navegador do bot e liberar o preenchimento depois que os dados manuais estiverem prontos.

Fluxo recomendado no painel:

1. Selecione a planilha recebida do cliente ou use o modelo novo.
2. Clique em `Carregar abas` e escolha a aba com as amostras.
3. Clique em `Gerar prévia`.
4. Revise a grade de `Recebimento e conferência`; corrija células, desmarque linhas que não devem entrar ou use `Adicionar linha`.
5. Clique em `Salvar conferência`.
6. Clique em `Abrir navegador`, preencha os dados manuais no sistema e então clique em `Começar preenchimento`.

Para usar o modelo novo de preenchimento direto:

```powershell
.\run_bot.cmd -Entrada "C:\Users\comer\Documents\Codex\2026-06-05\quero-criar-um-bot-de-automa\outputs\Modelo Entrada Amostras Bot.xlsx" -Abas "Entrada Bot" -SomentePreparar
```

Confira o CSV gerado. Se estiver certo, rode sem `-SomentePreparar`:

```powershell
.\run_bot.cmd -Entrada "C:\Users\comer\Documents\Codex\2026-06-05\quero-criar-um-bot-de-automa\outputs\Modelo Entrada Amostras Bot.xlsx" -Abas "Entrada Bot"
```

O fluxo abaixo continua válido para planilhas antigas no formato por abas:

Abra o PowerShell nesta pasta e execute:

```powershell
.\run_bot.cmd -Abas "Fazenda Canel (4)" -SomentePreparar
```

Confira o arquivo `amostras_preparadas.csv`. Se a prévia estiver correta, rode:

```powershell
.\run_bot.cmd -Abas "Fazenda Canel (4)"
```

O navegador vai abrir. Faça login, abra a tela **Cadastro - Pedidos**, preencha manualmente solicitante, proprietário, propriedade, faturamento e os outros dados individuais. Quando estiver pronto para preencher **Dados do Pedido**, volte ao PowerShell e pressione `ENTER`.

## Exemplos úteis

Rodar só as 5 primeiras operações para teste:

```powershell
.\run_bot.cmd -Abas "Fazenda Canel (4)" -Limite 5
```

Quando a planilha não tiver tipo preenchido:

```powershell
.\run_bot.cmd -Abas "Paulo Humberto " -TipoPadrao "Solo" -ServicoPadrao "Completa + P resina"
```

Gerar uma operação por linha da planilha, sem agrupamento:

```powershell
.\run_bot.cmd -Abas "Fazenda Canel (4)" -Modo individual
```

Mostrar o que seria feito sem abrir o navegador:

```powershell
.\run_bot.cmd -Abas "Fazenda Canel (4)" -DryRun
```

## Como a planilha é interpretada

O preparador procura uma linha de cabeçalho com campos como `TALHÃO`, `ID`, `AM.`, `PROF.`, `MATERIAL` e `ANÁLISE`.

Regras principais:

- `MATERIAL` vira o campo **Tipo**.
- `ANÁLISE` vira o campo **Serviço**.
- Se `MATERIAL` ou `ANÁLISE` vierem em branco nas linhas seguintes, o valor anterior é reaproveitado.
- `TALHÃO` também é preenchido para baixo quando aparece só na primeira linha do bloco.
- A planilha `Serviços.xlsx` é usada para converter nomes/siglas para o nome do serviço da aba correspondente.
- O convênio padrão é `Nenhum`, salvo se houver coluna `CONVÊNIO`.

No modo `agrupar`, códigos como `P-1`, `P-2`, `P-3` viram:

- **Nome da Amostra**: `P-`
- **Nº Inicial**: `1`
- **Qtde**: `3`

Quando o mesmo número tem duas profundidades, por exemplo `0-20` e `20-40`, o bot usa **Profundidade** e **Profundidade 2** para deixar o próprio sistema gerar as duas linhas.

## Se algum campo não for encontrado

O bot tenta encontrar os campos pelo texto do rótulo. Se o sistema mudar ou algum componente for diferente, preencha o seletor CSS correspondente em `config.exemplo.json`.

Exemplo:

```json
{
  "selectors": {
    "tipo": "select[name='tipo']",
    "servico": "select[name='servico']",
    "adicionar": "button:has-text('Adicionar')"
  }
}
```

Depois rode novamente o `run_bot.cmd`.
