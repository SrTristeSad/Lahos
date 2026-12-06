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

Esta versão é instalação inicial, não atualização in-place: recusa /opt/lahos existente. Backup e restauração offline são descritos abaixo. Atualização de versão, rollback, monitoramento contínuo e isolamento avançado permanecem pendentes. Não use dados reais. Testes CI validam geração de configuração e formato de migrações, mas não executam instalação root/systemd em uma máquina Ubuntu real.


## Backup e restauração offline

Requer pg_dump e pg_restore da mesma versão principal do PostgreSQL local; o utilitário valida essa correspondência antes de backup/restauração. Instalações criadas pelo instalador atualizado registram o commit em /opt/lahos/.release-commit. Instalações anteriores sem esse arquivo não são aceitas automaticamente; não invente um identificador de versão. Somente os arquivos rastreados do release são instalados, mas as dependências npm ainda não são totalmente reproduzíveis.

Pare todos os serviços e qualquer worker/cliente manual. Garanta que nenhum serviço seja iniciado externamente durante o backup ou a restauração. Não há bloqueio distribuído contra processos externos. PostgreSQL permanece ligado.

```bash
sudo python3 /opt/lahos/scripts/lahosctl.py stop
sudo python3 /opt/lahos/scripts/lahosctl.py backup
# Use o nome exato exibido pelo comando:
sudo python3 /opt/lahos/scripts/lahosctl.py verify-backup NOME_DO_BACKUP
sudo python3 /opt/lahos/scripts/lahosctl.py start
```

O snapshot fica em /var/backups/lahos/NOME_DO_BACKUP, diretório root 0700 com arquivos 0600. Inclui oito dumps custom PostgreSQL, dez arquivos de ambiente, mídia e manifesto de versão, major PostgreSQL e SHA-256. Publica o diretório final somente após verificar todos os arquivos e listar os dumps. Falha deixa os serviços parados. Não inclui dependências, código, logs, configurações do SO, TLS, firewall, backups externos ou dados fora dos diretórios gerenciados.

**O backup NÃO é criptografado e contém senhas, chaves e dados privados.** Use armazenamento e transporte criptografados, cópia offline protegida e controle de acesso. SHA-256 detecta corrupção acidental, não autentica um backup contra um atacante que também altera o manifesto. Nunca restaure dumps de origem não confiável: pg_restore pode executar SQL. Não envie backups ao GitHub. Não há retenção, compactação de mídia, assinatura, backup incremental, agendamento nem recuperação automática de falhas.

Em outra máquina: instale as dependências e o exato commit do backup usando install, mas não execute configure/migrate/start/enable. Crie /var/backups/lahos com root 0700 e transfira o diretório do snapshot com ferramenta segura, preservando root 0700/0600. Inicialize o PostgreSQL local com o mesmo major. Execute verify-backup, depois:

```bash
sudo python3 /opt/lahos/scripts/lahosctl.py restore NOME_DO_BACKUP --confirm NOME_DO_BACKUP
sudo python3 /opt/lahos/scripts/lahosctl.py units
sudo python3 /opt/lahos/scripts/lahosctl.py start
sudo python3 /opt/lahos/scripts/lahosctl.py status
```

A restauração copia as configurações originais (incluindo SUBJECT_KEY, essencial para manter a associação pseudônima), cria os papéis e bancos com os mesmos segredos, restaura cada dump em transação independente, verifica os hashes das migrações e copia mídia com o usuário local correto. Não aceita bancos com objetos, configurações divergentes ou mídia preexistente. Não usa --clean, DROP DATABASE ou reset de senhas. A restauração não é atômica entre bancos: se falhar, um marcador /etc/lahos/.restore-in-progress impede start/enable pelo LahosCTL. Não remova o marcador sem inspeção e recuperação manual em destino dedicado. Não use systemctl diretamente para contornar o marcador. Nunca restaure sobre o servidor original. Valide login, perfis, bloqueios, arquivos e administração antes de desligar a máquina antiga; não execute simultaneamente duas cópias de produção com as mesmas credenciais. Sessões não expiradas podem permanecer válidas, pois são restauradas do banco. Rotação de credenciais e revogação global de sessões pós-migração ainda não automatizadas.

Testes unitários verificam manifesto, adulteração, links e comandos seguros. O CI inclui um teste PostgreSQL descartável de dump/restore, preservação de dados e sequência, e falha transacional quando o destino contém tabelas. Não é um teste completo da restauração dos oito bancos e da mídia em uma máquina real com systemd.


## Atualização offline e rollback de código

Use um checkout Git confiável contendo este protocolo. Confira o commit antes de executar com sudo. Instalações sem .release-commit exigem adoção manual; não invente o SHA. Pare todos os serviços e clientes manuais.

```bash
sudo python3 /opt/lahos/scripts/lahosctl.py stop
sudo python3 scripts/lahosctl.py update --source /caminho/do/checkout
sudo python3 /opt/lahos/scripts/lahosctl.py version
sudo python3 /opt/lahos/scripts/lahosctl.py start
sudo python3 /opt/lahos/scripts/lahosctl.py status
```

A atualização compila o release em área separada, valida o conjunto de chaves de configuração e endpoints, exige migrações append-only, cria backup obrigatório e grava marcador de manutenção antes de arquivar o release antigo em /opt/lahos-releases/COMMIT e trocar o diretório ativo. Aplica migrações, verifica histórico e reinstala unidades. Não altera senhas, não instala novas versões do SO ou PostgreSQL, não reinicia automaticamente. Não suporta mudança de topologia nem adição automática de configurações. Não há download automático de atualizações.

As unidades geradas bloqueiam início enquanto os marcadores restore/update existirem. A troca usa duas renomeações, não é atômica em conjunto com migrações de vários bancos. Falha exige intervenção manual; preserve backup, versões e marcador. Não contorne o bloqueio via systemctl. Restaure o backup pré-atualização em destino limpo se necessário; não apague bancos originais. Não há rollback automático de dados. Não inicie serviços externamente durante manutenção.

Rollback de código: com serviços parados, execute `sudo python3 /opt/lahos/scripts/lahosctl.py rollback COMMIT_COMPLETO --confirm COMMIT_COMPLETO`. Somente aceita releases arquivados contendo este protocolo e com hashes de migrações exatamente iguais ao histórico de todos os bancos. Cria outro backup antes da troca; nunca executa SQL reverso. Releases anteriores ao protocolo não são aceitos. Igualdade de esquema não garante compatibilidade semântica. Valide aplicação e dados antes de reiniciar. Não há limpeza automática do arquivo de releases. Testes unitários cobrem histórico e hashes; o ciclo completo em Linux real ainda não foi validado.
