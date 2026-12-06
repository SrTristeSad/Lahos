# LahosCTL — instalação local nativa

Primeira versão para Ubuntu Server 24.04 LTS ou Linux equivalente com Python 3.12+, systemd, PostgreSQL local, Git, FFmpeg e Node.js 22+ com npm em /usr/bin/node. Instale essas dependências por fontes confiáveis antes de usar. Não instala pacotes do sistema nem usa Docker. Apenas servidor de desenvolvimento restrito: as unidades usam NODE_ENV=production para manter os mecanismos sintéticos desligados, não significa que o produto está pronto para produção.

Em uma máquina nova, clone o repositório e confira o commit antes de executar scripts privilegiados. Execute a partir do checkout confiável:

```bash
sudo python3 scripts/lahosctl.py install
sudo python3 /opt/lahos/scripts/lahosctl.py configure
sudo python3 /opt/lahos/scripts/lahosctl.py databases
sudo python3 /opt/lahos/scripts/lahosctl.py migrate
sudo python3 /opt/lahos/scripts/lahosctl.py units
sudo python3 /opt/lahos/scripts/lahosctl.py start
sudo python3 /opt/lahos/scripts/lahosctl.py status
```

Depois de validar, use enable para inicialização automática. stop/disable interrompem ou desabilitam a inicialização; logs messenger (ou outro nome) consulta as últimas 100 linhas. A API administrativa não passa pelo Gateway. O primeiro proprietário ainda precisa ser criado pelo procedimento do Admin README; utilize um ambiente seguro com DATABASE_URL, sem imprimir o segredo. O servidor usa portas 4100–4109 apenas em loopback. Não abra portas públicas; sem TLS e sem configuração LAN automática.

Instalação copia apenas arquivos rastreados de HEAD, compila Identity e instala dependências npm como usuário lahos_build sem login. Não executa npm como root. Dependências ainda não têm lockfiles reproduzíveis em todos os serviços; revise a cadeia de suprimentos e use apenas checkout confiável. Cada serviço recebe usuário Linux separado, exceto Media e Media Worker que compartilham o diretório de mídia. Arquivos de código ficam sob root; /etc/lahos é root 0700, arquivos 0600; segredos independentes gerados com CSPRNG e distribuídos em pares correspondentes. Não use esses arquivos em Git. Não há credenciais padrão de administrador. Não há rotação automática. A configuração é criada como conjunto, não sobrescrita. Falha por configuração incompleta deve ser corrigida manualmente sem apagar credenciais existentes.

PostgreSQL: um banco e papel de login não-superusuário por serviço persistente, conexão TCP loopback, senhas aleatórias, CONNECT/TEMP revogados de PUBLIC nos bancos gerenciados. Usa runuser postgres para provisionar. Exige PostgreSQL com autenticação local de senha (SCRAM recomendada). Não altera pg_hba.conf, firewall, portas ou credenciais existentes. Se banco/papel existente for incompatível, falha em vez de resetar senha. Não é um instalador de cluster multi-host.

Migrações: somente com serviços parados; histórico por banco com SHA-256 dos arquivos; migração e registro na mesma transação. Não altera migrações aplicadas nem adota bancos antigos sem histórico automaticamente. Falha parcial entre bancos pode exigir intervenção; não há rollback distribuído. Não apague bancos para contornar erros. Use backup antes de qualquer mudança.

Esta versão é instalação inicial, não atualização in-place: recusa /opt/lahos existente. Backup abrangente, restauração testada, atualização de versão, rollback, monitoramento contínuo, isolamento avançado e migração entre máquinas são próximas etapas. Não use dados reais. Testes CI validam geração de configuração e formato de migrações, mas não executam instalação root/systemd em uma máquina Ubuntu real.
