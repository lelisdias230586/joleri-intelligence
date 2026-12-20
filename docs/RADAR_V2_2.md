# Radar Joleri 2.2

O Radar Joleri é uma experiência de teste para assinantes. Ele exibe o histórico de BTC, ETH e BNB em USDT e compara os fechamentos na mesma hora. A opção de comparar por hora move o marcador nos três gráficos. O preço em destaque, a variação, a máxima e a mínima resumem as 24 horas completas. Cada gráfico usa sua própria escala.

Os dados de mercado vêm da [API pública de mercado da Binance Spot](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints). A consulta dispensa credenciais da corretora. O painel não executa operações de mercado, não prevê preços e não atribui cotação ao JOLR.

## Uso local

Na raiz do projeto, com Node.js 22.13 ou mais recente, execute

```powershell
npm ci
npm run check
npm run dapp
```

Abra [o painel local](http://127.0.0.1:5173). O último comando compila o painel e o servidor e inicia ambos nesse endereço. Para reabrir uma compilação existente use `npm run dapp:serve`. O HTML estático isolado não atende às rotas da área do assinante.

1. Consulte o estado da Joleri Tester. A simulação de planos continua disponível sem carteira.
2. Com o plano ativo e o saldo mínimo, conecte a conta de teste na rede 97 e escolha **Entrar com a carteira**. A assinatura de entrada confirma a titularidade da conta. O pedido não inclui pagamento ou autorização de gasto.
3. Confira a origem, o endereço, a rede e o texto exibido na carteira. A mensagem de entrada segue o formato [Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) e vence em dois minutos. O servidor aceita a confirmação uma única vez.
4. Use **Atualizar radar** para solicitar uma nova leitura. Mesmo se houver preços em cache, o servidor confere o contrato novamente. A tela remove os dados após até um minuto. A sessão dura até dez minutos.
5. Use **Encerrar sessão** para sair do radar. Mudar de conta ou de rede também limpa a visualização e solicita o encerramento da sessão.

O teste admite somente a Joleri Tester como conta externa comum (EOA). A entrada com carteira de contrato não está implementada. A conta precisa ter uma assinatura válida na testnet. O servidor não recebe chaves privadas nem a frase de recuperação.

## Regras do servidor

O aplicativo atende apenas em 127.0.0.1. O navegador usa a mesma origem e envia JSON por POST. O servidor limita o tamanho do corpo, valida a origem e o host, e mantém os desafios e as sessões em memória. A sessão usa um identificador aleatório em cookie HttpOnly com SameSite Strict e é substituída quando a mensagem é confirmada. Reiniciar o servidor invalida todas as sessões.

| Rota | O que confere |
| --- | --- |
| `/api/challenge` | Conta permitida e criação do desafio de uso único |
| `/api/login` | Assinatura da mensagem criada pelo servidor com domínio, endereço, rede, identificador e prazo |
| `/api/radar` | Sessão, carteira, rede 97, vínculo do Access ao JOLR V2, validade, plano e saldo contratado |
| `/api/logout` | Remoção da sessão ou do desafio pendente |

O servidor valida localmente a assinatura da mensagem com Viem. A autorização de leitura usa um cliente RPC próprio. O Access e o vínculo ao token são consultados no mesmo bloco. Blocos com mais de 120 segundos de atraso ou mais de 15 segundos à frente do relógio local interrompem a consulta. Manter o relógio do computador sincronizado é importante.

As consultas de mercado pedem apenas dados públicos dos três símbolos. Cada série precisa conter 24 intervalos de uma hora consecutivos e completos. O serviço desconsidera a hora em andamento. Se faltar uma série, o painel identifica o par indisponível. Se faltarem todas, o serviço devolve erro. As respostas do servidor ao navegador usam `no-store`. O cache interno compartilha somente preços por até 60 segundos, sem atravessar a mudança de hora.

## Evidências de 20/12/2026

- Instalação limpa, TypeScript, build do servidor e da interface, e 57 testes aprovados. Os 17 novos testes em `test/JoleriMembers.ts` verificam os cálculos, as leituras do contrato, a autenticação e o encerramento da sessão.
- No Chromium com carteira e contratos locais, o ensaio confirmou entrada, atualização, encerramento e nova entrada. O servidor bloqueou o radar com 9.999 JOLR e liberou a leitura ao recuperar os 10.000 JOLR do Basic ainda vigente. A carteira local não precisou pagar outra mensalidade. O seletor de hora e o painel foram exercitados em seis larguras.
- Uma consulta independente à fonte pública retornou as três séries horárias. Na BSC Testnet, o bloco 149.632.106 indicou que a assinatura da Joleri Tester estava vencida, com saldo de 10.000 JOLR e aprovação de 0 JOLR. O servidor recusou o acesso. Nenhuma transação foi enviada à rede pública.
- `npm run audit:prod` retornou zero alertas nas dependências de produção após as atualizações. A cobertura de 100% de linhas e instruções refere-se apenas aos contratos JoleriAccess e JoleriToken.

O servidor é local, de processo único e destinado à homologação. O teste de entrada por uma extensão MetaMask real com assinatura ativa na rede pública continua pendente. A versão não foi publicada em um servidor de internet, não modificou os contratos e não passou por auditoria externa.
