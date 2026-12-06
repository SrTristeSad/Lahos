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
