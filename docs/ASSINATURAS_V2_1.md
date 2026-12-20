# Joleri Intelligence · Painel de assinaturas 2.1

A versão 2.1 atualiza a interface e a verificação de pagamentos. Os contratos, endereços V2, a distribuição e as permissões administrativas permanecem inalterados. O painel só usa a BNB Smart Chain Testnet (rede 97). Todos os valores são de teste.

## Consultar e simular

Com as dependências instaladas por `npm ci`, execute `npm run dapp` e abra [o painel local](http://127.0.0.1:5173). O painel consulta a Joleri Tester pelo [RPC da BNB Chain](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/). Cada atualização usa um único número de bloco para os saldos, o acesso e as condições dos planos. O bloco e a hora aparecem abaixo do cartão de acesso.

Escolha um plano e de 1 a 12 períodos de 30 dias. O pagamento corresponde à mensalidade multiplicada pela quantidade de períodos. A carteira precisa ter esse valor mais o saldo mínimo, que permanece com o assinante. As taxas da rede usam tBNB à parte.

| Plano | Mínimo mantido | Pagamento por 30 dias | Necessário para 30 dias | Necessário para 360 dias |
| --- | ---: | ---: | ---: | ---: |
| Basic | 10.000 | 500 | 10.500 | 16.000 |
| Pro | 50.000 | 2.000 | 52.000 | 74.000 |
| Elite | 200.000 | 7.500 | 207.500 | 290.000 |

Os montantes da tabela estão em JOLR. A aritmética usa inteiros com 18 casas decimais. O painel aceita simulações com saldo insuficiente e bloqueia o envio.

## Operações com carteira

1. Use **Conectar MetaMask** para selecionar a conta Joleri Tester na rede 97. Outra conta permite apenas consulta. A restrição de conta existe na interface. O contrato mantém suas próprias regras de acesso.
2. Se já existir uma aprovação de valor diferente, use **Zerar aprovação** e confira a confirmação antes de aprovar o total exato. A aprovação autoriza o contrato Access a gastar esse total. A compra ocorre em outra transação.
3. Confira plano, duração e destino no resumo e na carteira. Cada ação exige confirmação explícita. O painel simula a operação antes de pedir a assinatura.
4. Aguarde a conferência do recibo e da nova leitura. Se a conexão cair após o envio, consulte o link da transação e use **Atualizar** antes de repetir qualquer operação. Sair da carteira no painel encerra a sessão local. Essa ação preserva as permissões que já foram gravadas na rede.

A extensão do mesmo plano soma tempo ao vencimento atual. Depois de vencer, a contagem começa no bloco da nova compra. Se o saldo cair abaixo do mínimo durante o período pago, o painel informa quanto falta para recuperar o acesso sem cobrar novamente. A troca de plano só fica disponível após o vencimento. Pausas, alteração de preço, de mínimo ou de tesouraria impedem novas compras pela interface até revisão. Uma mudança de conta ou rede invalida a consulta em andamento.

## Conferir o pagamento e o estado atual

```powershell
npm run validate:subscription-v2
```

O comando usa somente leituras com Viem. A variável de ambiente opcional `BSC_TESTNET_RPC_URL` substitui o endereço público. Não é necessário configurar chave de implantação.

- `payment` verifica a [primeira compra Basic](https://testnet.bscscan.com/tx/0xe8dbf60d3997f817ad344893959d69b8313362261b031d807db1c0a5a0fcd021), o bloco 122.632.073, a chamada, o recibo, a transferência de 500 JOLR à tesouraria e o evento de compra com validade de 30 dias.
- `current` verifica a configuração V2 e mostra saldo, aprovação, prazo, situação e eventual falta de saldo para um período de cada plano. Os estados possíveis são `none`, `active`, `suspended` e `expired`.
- A saída 0 indica que as consultas e verificações solicitadas passaram. Para saber se o acesso está ativo, consulte `current.active`. O comando retorna erro em caso de falha de consulta ou divergência de recibo, mesmo que outra etapa tenha retornado dados.

Para repetir as conferências de saldos ao final do bloco da compra, use um RPC de teste que mantenha o estado histórico e execute

```powershell
$env:JOLERI_ARCHIVE = "1"
try { npm run validate:subscription-v2 } finally { Remove-Item Env:JOLERI_ARCHIVE }
```

Os saldos desse bloco aparecem em `endOfPaymentBlock`. Um nó sem histórico pode fornecer o recibo e recusar as consultas de saldo do bloco antigo. Nesse caso, a conferência opcional retorna erro e não substitui os saldos antigos pelos atuais.

## Evidências de 20/12/2026

- `npm run check` passou na compilação, na verificação TypeScript e nos 40 testes. Dos 40, 15 foram adicionados nesta versão. Os testes estão em `test/JoleriPanel.ts`.
- `npm run coverage` registrou 100% das linhas e instruções de JoleriToken e JoleriAccess. Essa métrica não inclui a interface ou o adaptador de vesting. Há teste funcional do vesting.
- A compilação com perfil `production`, a implantação local com Ignition, o build do painel e `npm run audit:prod` passaram. O audit cobre as dependências de produção declaradas no npm.
- O ensaio no Chromium usou uma carteira simulada e endereços de um nó local Hardhat. Foram exercitados os 36 cálculos, cancelamento, aprovação, revogação, compra, extensão, bloqueio de troca de plano, mudança de conta e invalidação de uma leitura em curso.
- Na rede pública de teste, a consulta confirmou o recibo original e o vencimento em 31/08/2026 às 21h31 no horário de Brasília. No bloco 149.628.565, a conta tinha 10.000 JOLR, sem aprovação pendente. Faltavam 500 JOLR para um novo período Basic. Os RPCs públicos consultados não permitiram confirmar os saldos históricos do bloco antigo.
- Nenhuma transação foi transmitida à rede pública durante essa validação. Ainda falta testar uma renovação com a extensão MetaMask real e o saldo de teste necessário. A validação local não equivale a uma auditoria independente.

O próximo passo funcional é vincular a sessão do produto à comprovação da titularidade da carteira e verificar `accessStatus` no servidor a cada requisição protegida. O painel é uma interface de teste e não autoriza acesso a conteúdo privado.
