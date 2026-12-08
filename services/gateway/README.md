# Gateway

Node.js 22+. Sem dependências npm externas. Entrada HTTP para o Identity Service; não substitui autenticação ou TLS.

```sh
cd services/gateway
cp .env.example .env
npm test
npm start
curl http://127.0.0.1:4100/health
curl http://127.0.0.1:4100/v1/health
```

O Identity Service deve estar ativo na porta 4101. Para movê-lo a outro servidor, altere IDENTITY_URL; proteja a comunicação entre máquinas com TLS ou rede privada. Somente rotas explicitamente autorizadas são encaminhadas. Limite de corpo: 64 KiB (não destinado a upload). A autenticação é validada pelo Identity. O gateway não deve ser exposto à internet ainda: faltam TLS, limitação de requisições, controle de concorrência e observabilidade. Não envia cookies nem encaminha redirecionamentos.

## Proteções do transporte JSON

Limites por processo: 64 requisições JSON em andamento, no máximo 16 por origem de upstream, corpo 64 KiB, resposta decodificada 1 MiB, alvo 4096 caracteres e cabeçalhos 16 KiB. Excesso de capacidade retorna 429 com Retry-After: 1; resposta interna grande retorna 502 sem encaminhar conteúdo parcial. O slot fica reservado até terminar tanto a operação quanto a resposta ao cliente; desconexão aborta o fetch em andamento, sem garantir cancelamento de uma transação já aceita pelo serviço. Os limites não abrangem streaming de mídia ou WebSocket, que possuem controles próprios. Saúde local continua acessível sob saturação JSON. Nenhum retry automático. Não são limites por usuário/IP, proteção DDoS, benchmark de memória ou substituto de TLS/reverse proxy. Testes exercitam respostas grandes, concorrência e desconexão.
