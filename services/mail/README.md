# Lahos Mail — entrega privada (fundação)

Serviço Node.js 22 independente, sem dependências externas npm e sem banco. Escuta somente 127.0.0.1:4110. Ainda NÃO é instalado pelo LahosCTL, não está no Gateway e não é chamado pelo Identity. Não existe recuperação de conta funcional nesta etapa. O modo padrão não envia e-mails. Não use dados reais.

O endpoint privado POST /internal/v1/deliver exige chave aleatória de 32 bytes em X-Service-Key. Aceita exclusivamente deliveryId (UUID), purpose (verify-email ou recover-password), to (endereço), code (oito dígitos) e expiresInMinutes (1–15). Gera texto fixo, sem HTML, anexos, remetente fornecido pelo cliente ou conteúdo livre. Nunca devolve código/endereço. GET /health indica processo e configuração, não entrega real.

## Contrato de transporte futuro

Um operador deve integrar e validar um relay HTTPS confiável que receba POST com deliveryId, to, subject, text, autenticação Bearer e Idempotency-Key; responda HTTP 202 apenas quando aceitar a responsabilidade pela entrega. A configuração MAIL_DELIVERY_ENABLED=true exige MAIL_SERVICE_KEY, MAIL_RELAY_URL HTTPS e MAIL_RELAY_TOKEN. Nenhuma credencial padrão. Não existe integração SMTP ou provedor específico; não execute com dados reais até homologação. Relay precisa aplicar deduplicação persistente, política de retenção e proteção de credenciais, além de confirmação de domínio/remetente. Não se considera 202 como confirmação de chegada na caixa postal. Falha ambígua não é reenviada automaticamente.

O serviço limita duas entregas concorrentes e 30 tentativas por minuto por processo, corpo 4 KiB, timeout de transporte 8 segundos, não segue redirecionamentos, não registra corpos de requisição ou respostas de terceiros. A deduplicação local só impede envio simultâneo do mesmo ID; não é durável. O Identity ainda deverá emitir e validar desafios com validade curta, limite por conta/endereço, armazenamento seguro, revogação, resposta não enumerável, prevenção de reuso e confirmação prévia de propriedade do endereço para permitir recuperação. Nenhum bypass de maioridade. Não adicionar rota pública antes de completar esses requisitos. A senha e os códigos não devem ser enviados a serviços de logging.

Testes: cd services/mail && npm test. Usam relay falso e endereço example.test, sem enviar e-mail.

Identity now implements the private challenge contract in non-production test mode (migration 008), including confirmation of the registered email and recovery of previously confirmed addresses. Gateway remains unchanged; no public recovery or real mail delivery is enabled. See ../identity/README.md.

## Managed installation
Fresh LahosCTL installs now include Mail as an eleventh service, loopback 4110, no database. The managed unit runs with delivery disabled, blank keys and systemd IP restrictions to localhost. The status and infrastructure panel report process health, not delivery readiness. No public routes or provider credentials. Existing pre-Mail installations cannot be updated automatically: the new Identity configuration keys force the previous release's candidate check to reject the topology change, and the current release requires mail.env. Do not add files manually or remove the compatibility guard; retain the old installed release and its backup until a topology migration is implemented. Backups and restores require their exact matching release; new backups include eleven configuration files and eight database dumps. The synthetic lab stays on its existing nine-service topology and does not enable account mail.

A migração offline específica `upgrade-mail` agora foi adicionada ao LahosCTL para instalações anteriores compatíveis. Não use `update` comum para mudar topologia. Consulte docs/lahosctl.md; o transporte continua desabilitado. Backup anterior permanece vinculado ao release anterior.
