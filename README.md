# Lahos

Lar + Host. Rede social para adultos.

Backend distribuído, sem dependência de Docker. O primeiro serviço é Identity, responsável por contas, sessões e perfis. Consulte `services/identity/README.md` para instalação local.

Não utilize dados reais de usuários durante o desenvolvimento. Verificação de maioridade e modo Super Adulto ainda não implementados.

## Administração

API administrativa independente em `services/admin`, porta local 4109, não exposta no Gateway. Consulte `services/admin/README.md` para criar o primeiro proprietário e executar os testes. O painel visual e as operações de moderação da rede social permanecem pendentes.
