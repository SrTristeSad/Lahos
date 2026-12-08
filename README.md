# Lahos

Lar + Host. Rede social para adultos.

Backend distribuído, sem dependência de Docker. O primeiro serviço é Identity, responsável por contas, sessões e perfis. Consulte `services/identity/README.md` para instalação local.

Não utilize dados reais de usuários durante o desenvolvimento. Verificação de maioridade e modo Super Adulto ainda não implementados.

## Administração

API administrativa independente em `services/admin`, porta local 4109, não exposta no Gateway. Consulte `services/admin/README.md` para criar o primeiro proprietário e executar os testes. O painel visual e as operações de moderação da rede social permanecem pendentes.

## Modo restrito

O Identity possui uma base de autorização temporária separada da sessão comum (migração 005). Apenas testes sintéticos internos, desabilitada em produção. Não há conteúdo restrito disponível, classificação integrada ou aplicativo completo. Consulte `services/identity/README.md`.

## Instalação e gerenciamento

O utilitário nativo `scripts/lahosctl.py` organiza instalação inicial, configuração de credenciais, bancos, migrações, unidades systemd, status e logs. Veja [o guia LahosCTL](docs/lahosctl.md). Não exige Docker. Inclui backup e restauração offline gerenciados; atualização automática ainda pendente.

O LahosCTL oferece atualização offline e rollback de código com esquema compatível. Não há rollback automático de dados nem atualização pela internet.

Diagnóstico local e coleta periódica opcionais: `lahosctl.py diagnose` e `lahosctl.py monitor enable`. Sem nova porta pública; veja o guia LahosCTL.

## Painel administrativo web

Lahos Admin em React/TypeScript, servido pela Admin API local. Consulte `services/admin/README.md`. Denúncias e históricos usam dados reais da API; sem acesso público.

## Aplicativo social

Primeira versão Flutter/Dart em `apps/lahos_app/`. Consulte [o guia Android](apps/lahos_app/README.md). Edição comum, acesso social condicionado à maioridade confirmada pelo servidor; sem distribuição de mídia ou modo restrito.

### APK Android local de desenvolvimento

O workflow [Lahos App CI](https://github.com/SrTristeSad/Lahos/actions/workflows/app-ci.yml) agora inclui build debug e artefato para main, condicionado à aprovação da análise/testes e verificação do APK. Instruções de instalação por USB e túnel SSH: [guia Android](apps/lahos_app/README.md#apk-de-desenvolvimento-windows--android). Sem distribuição pública ou assinatura de produção.

Para instalar o APK de desenvolvimento no Windows, consulte o [guia de instalação local assistida](docs/android-local.md). O script auxiliar verifica o artefato e solicita confirmação antes da instalação; não desinstala versões anteriores.

### Laboratório local descartável

[Guia do laboratório nativo](docs/lab-local.md): validação ponta a ponta dos serviços com bancos temporários e contas sintéticas, sem Docker e sem tocar na instalação oficial. Permite teste manual do APK pelo túnel SSH.

### Instalação inicial assistida

O [guia de servidor Linux](docs/server-local.md) agora apresenta `host-check`, `setup --confirm SHA_COMPLETO` e `admin-bootstrap`. Instalação nativa em Ubuntu 24.04, sem Docker, sem apagar bancos existentes e sem abrir portas públicas.

### Lahos Mail (fundação)

[Serviço independente de entrega de e-mails](services/mail/README.md), com contrato privado e transporte HTTPS opcional desligado por padrão. Ainda não integrado ao instalador, Identity ou Gateway; nenhuma recuperação real ativa.

Mail integra a topologia de novas instalações gerenciadas, sem entrega, credenciais ou recuperação pública. Atualização de instalações anteriores à topologia Mail usa o comando offline específico upgrade-mail, não update comum. Consulte [LahosCTL](docs/lahosctl.md).
