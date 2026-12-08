# Servidor local Linux — Lahos

Perfil inicial: Ubuntu Server 24.04 LTS, PostgreSQL 16, Node.js 22+ em /usr/bin/node, Python 3.12, systemd e FFmpeg. Sem Docker. Use máquina dedicada e checkout Git confiável. Não execute comandos privilegiados de um checkout que não revisou.

## Preparar dependências

No Ubuntu, instale os pacotes pelos repositórios configurados e confiáveis:

```sh
sudo apt update
sudo apt install git python3 postgresql-16 postgresql-client-16 ffmpeg ca-certificates build-essential pkg-config
sudo systemctl start postgresql
```

Instale Node.js 22+ e npm separadamente por uma fonte confiável adequada ao Ubuntu; o instalador não baixa scripts externos nem modifica repositórios APT. Verifique `/usr/bin/node --version`. Não substitua uma instalação do Node sem avaliar dependências. 

## Instalar em máquina nova

Clone o repositório (se privado, autentique-se pelo método Git/SSH apropriado). Confira o SHA do commit e o código.

```sh
git clone https://github.com/SrTristeSad/Lahos.git
cd Lahos
python3 scripts/lahosctl.py host-check
git rev-parse HEAD
```

Use o SHA completo revisado no comando abaixo, substituindo SHA_DO_COMMIT:

```sh
sudo python3 scripts/lahosctl.py setup --confirm SHA_DO_COMMIT
```

O comando exige PostgreSQL 16 já ligado, portas 4100–4110 livres, ausência de instalação/configuração, dados, unidades e bancos/papéis Lahos. Instala código rastreado, compila dependências como usuário sem privilégios, gera segredos, provisiona bancos e migrações, instala unidades. Por padrão deixa serviços parados. Acrescente --start se desejar iniciar imediatamente e checar saúde. Nunca habilita no boot sozinho. Se falhar, preserve os arquivos e siga o guia [LahosCTL](lahosctl.md); não apague bancos ou tente setup novamente sobre instalação parcial. Não há rollback destrutivo.

```sh
sudo python3 /opt/lahos/scripts/lahosctl.py admin-bootstrap owner
sudo python3 /opt/lahos/scripts/lahosctl.py start
sudo python3 /opt/lahos/scripts/lahosctl.py status
```

O bootstrap pede a senha duas vezes em terminal, sem eco, exige 16–128 caracteres e recusa se já houver administrador. Para abrir o painel no PC, use túnel SSH `ssh -N -L 4109:127.0.0.1:4109 usuario@servidor` e abra http://127.0.0.1:4109. O Gateway permanece em 4100 no loopback; use o [guia Android](android-local.md) ou o [laboratório](lab-local.md) para testes sintéticos. Não exponha portas públicas.

Após validar a instalação, execute `sudo python3 /opt/lahos/scripts/lahosctl.py enable` se desejar iniciar no boot. Para métricas, use diagnose ou monitor enable. Consulte o guia LahosCTL para backup, restauração, atualizações e quarentena. Host-check é diagnóstico local, não garantia de capacidade; sugere pelo menos 4 GiB RAM e 5 GiB livres nos volumes de código e dados apenas para instalação inicial, não dimensionamento de produção. Instalação completa e bootstrap via systemd ainda precisam de validação em uma máquina física.

A instalação inicial atual inclui Mail desabilitado, porta 4110 em loopback. Para instalação anterior sem Mail, use a migração offline específica upgrade-mail, documentada no guia LahosCTL; não use setup nem update comum.
