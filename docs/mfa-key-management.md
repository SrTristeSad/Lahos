# Chaves MFA — requisitos de operação antes de produção

Estado: MFA é exclusivo do ambiente de teste, sem ativação no Gateway ou LahosCTL. Este documento define requisitos de implantação futura, não um procedimento de rotação implementado.

## Chaves independentes

- MFA_ENCRYPTION_KEY: 32 bytes aleatórios para AES-256-GCM dos segredos TOTP.
- MFA_RECOVERY_KEY: outros 32 bytes aleatórios para HMAC dos códigos de recuperação.
- Nunca reutilizar chaves do Mail, Identity, tokens ou outros serviços.
- Manter apenas em armazenamento de segredos controlado pelo operador. Não registrar em Git, logs, argumentos de processo ou APK. Não copiar chaves de fixtures.

## Backup e restauração

Antes de permitir MFA em produção, definir armazenamento protegido das chaves e backup criptografado separado dos dumps de banco, com inventário de versões e teste de restauração em ambiente isolado. Os backups gerenciados atuais não criptografam seus arquivos. Não usar dados de contas reais neste fluxo de teste.

A perda da chave de criptografia impede validação dos segredos TOTP; a perda da chave de recuperação impede validação dos códigos. Não desabilitar MFA automaticamente quando chaves estiverem ausentes ou inválidas. Se houver restauração de dados antigos, o estado dos fatores, dos contadores e dos códigos usados também pode retroceder. Exigir revisão antes de reabrir acesso; não fazer downgrade para código que ignora fatores ativos.

## Rotação futura

O esquema atual usa key_version=1. Não trocar simplesmente o valor das variáveis: registros existentes ficariam ilegíveis. A implementação futura precisa aceitar versões de chave explicitamente, realizar recriptografia autenticada por fator de forma transacional e validar todos os registros antes de retirar a versão antiga. HMAC de códigos de recuperação não pode ser convertido para outra chave sem os códigos originais; exigir regeneração autenticada de códigos ou manter a versão antiga protegida até expirar/substituir o conjunto. Definir também tratamento dos fatores pendentes e das substituições.

## Critérios para habilitar em produção

Testes de concorrência e falhas, gerenciamento de chaves, restauração e prevenção de reuso, política de recuperação sem contorno do segundo fator, limitação de abuso e observabilidade sem segredos, TLS e cliente Flutter compatível. Nenhuma rota pública ou configuração de produção deve ser habilitada antes desses requisitos. Não há rotação automatizada nem recuperação administrativa de MFA implementada nesta etapa.
