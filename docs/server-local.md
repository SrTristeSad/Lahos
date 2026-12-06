# Servidor local Linux

Instale Node.js 22+, PostgreSQL e Git. Configure o Identity conforme seu README, execute a migração e compile com npm run build. Teste ambos os serviços manualmente antes de instalar as unidades systemd.

Para instalação nativa em /opt/lahos, crie um usuário de sistema lahos sem login, coloque o código e os artefatos compilados em /opt/lahos com permissões de leitura para esse usuário e crie /etc/lahos/identity.env e /etc/lahos/gateway.env a partir dos exemplos. Restrinja os arquivos de ambiente a root (0600). Confirme o caminho de node com command -v node e ajuste as unidades se necessário.

```sh
sudo cp infrastructure/systemd/lahos-*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now lahos-identity lahos-gateway
sudo systemctl status lahos-identity lahos-gateway
curl http://127.0.0.1:4100/v1/health
```

Logs: journalctl -u lahos-identity -u lahos-gateway. Os serviços escutam somente no loopback por padrão. Não abra portas públicas. Para teste com celular na LAN, configure acesso privado ao gateway, nunca ao PostgreSQL ou ao Identity diretamente.

Migração: faça backup consistente do banco com pg_dump, preserve os arquivos de configuração privados e restaure em nova máquina. Os tokens de sessão persistem no banco; o endpoint do Identity é configurável no Gateway. Teste a restauração antes de desativar a máquina antiga.

Estado: configuração inicial, ainda não validada em Linux real.
