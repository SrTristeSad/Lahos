# Lahos App — edição comum

Base Flutter/Dart para Android, ligada ao Gateway real. Cadastro, login/logout, estado de maioridade, navegação, Feed de texto, canais, supergrupos e conversas privadas, notificações internas, nomes de perfis autorizados, perfis alternativos e central de mídias. Sem player ou publicação de mídia. Shorts indisponível. Sem modo restrito. Sem provedor real de maioridade: contas não verificadas não chegam à área social. Não use dados reais. Testes usam respostas sintéticas, nunca aprovam contas reais.

Tokens ficam apenas em memória. Login exige consulta independente da maioridade; voltar ao primeiro plano reconsulta o servidor. Falha bloqueia a área social. Sessão expirada ou 401 limpa o acesso. Sem refresh token, armazenamento seguro persistente ou bloqueio de captura de tela. As APIs continuam responsáveis por autorização.

## Desenvolvimento Android

Instale Flutter 3.35.7, Python 3, Android SDK e JDK compatível. A plataforma Android é gerada localmente, sem sobrescrever o código Dart existente.

```sh
cd apps/lahos_app
python3 tool/bootstrap_android.py
flutter pub get
flutter analyze
flutter test
```

Para testar via USB ou emulador com Gateway no mesmo PC, use adb reverse. Se o servidor for separado, abra primeiro um túnel SSH local no PC: ssh -N -L 4100:127.0.0.1:4100 usuario@servidor. Mantenha o Gateway em loopback, sem exposição pública.

```sh
adb reverse tcp:4100 tcp:4100
flutter run --dart-define=LAHOS_API_URL=http://127.0.0.1:4100 --dart-define=LAHOS_ALLOW_LOCAL_HTTP=true
```

HTTP somente em debug com opt-in e host local. Release exige HTTPS e não há domínio configurado. Não coloque segredos em dart-define. CI gera o host descartável, analisa, testa Dart e tenta compilar APK debug para main. Não há assinatura de produção, Google Play, iOS ou web. O build não certifica funcionamento em dispositivo real. Dependências não estão travadas por lockfile. Interface e tema são provisórios.

## Feed de texto

Perfil público publica texto (até 5000 caracteres), consulta Todos/Seguindo e segue/deixa de seguir; perfis alternativos curtem e comentam (até 2000 caracteres). O detalhe usa contagens reais da API, pagina comentários, permite denúncias de posts/comentários, exclusão de conteúdo próprio e bloqueio de conta pelo ID de perfil; desbloqueio por ID exato. Nomes autorizados são consultados pela API; avatares reais ainda indisponíveis. Sem upload, player, edição ou busca de usuários. Não reenvia publicações automaticamente após timeout; atualize antes de repetir (não há idempotência de publicação). Denúncias são aceitas com 202 e não implicam decisão automática. Testes MockClient verificam rotas, identidade selecionada e acesso negado; nenhum bypass de maioridade real.

## Canais

Criação dos três formatos, listagem paginada, detalhes, inscrições e seções próprias. Timeline tradicional e Comunidade de canais de vídeo permitem texto pelo proprietário. Curtidas e comentários usam a identidade selecionada e as contagens reais da API. Denúncias de canal, publicação textual e comentário; exclusão pelo proprietário ou autor conforme API. Proprietário pode consultar/excluir rascunhos existentes e aplicar/revogar banimento por ID de comentário. Sem busca de canais próprios, edição de canal, lista de banimentos, publicação/reprodução de mídia ou Shorts funcional. Não há contorno das flags de segurança; arquivos e vídeos ficam indisponíveis. As informações de administração vêm do canManage do servidor, não de inferência sobre perfis. Consulte o estado antes de repetir criação/publicação após falha de resposta.

## Messenger

Conversas privadas por ID de perfil, histórico paginado por sequência bigint, envio de texto e marcação explícita de leitura. Supergrupos: criação, entrada por ID, saída para membros, apresentação e aprovação, mensagens de texto, respostas de um nível, curtidas, denúncias, destaques do servidor, pendências pessoais, coleções com filtros e configurações. Proprietário/admin moderam apresentações e mensagens; proprietário altera cargos e banimentos por ID de perfil. O servidor decide participação e permissões. A identidade ativa é exibida e a troca de perfil remonta as telas. Coleções de mídia podem ser definidas, mas arquivos e mensagens de mídia não são exibidos. Atualização manual ou por eventos WebSocket, sem notificações push, criptografia ponta a ponta, descoberta de grupos ou denúncia de conversa privada (rota ainda ausente). Não há reenvio automático após timeout; confira o histórico. Testes de contrato simulam respostas sem alterar a segurança do backend. Teste físico continua pendente.

## Tempo real e notificações

WebSocket nativo Android, rota /v1/messenger/realtime, autenticação na primeira mensagem com o token da sessão e o perfil ativo; nenhuma credencial na URL. TLS obrigatório em release; WS somente no loopback de debug autorizado. Eventos são avisos de alteração, sem texto ou mídia. O cliente recarrega via HTTP autenticado, agrupa avisos em 750 ms, reconecta com backoff de 2 a 60 segundos mais jitter e consulta novamente a cada 45 segundos nas telas relevantes em primeiro plano. Não é garantia de entrega. Ao sair do app, trocar perfil ou perder autorização, fecha a conexão; ao voltar verifica maioridade antes de conectar novamente. Uma inscrição de grupo por conexão; ao mudar grupo abre nova conexão. Histórico paginado suspende atualização automática para não perder a posição. Configurações, filas de moderação e coleções administrativas continuam com atualização manual. Notificações privadas paginadas, filtro de não lidas, marcação explícita e abertura de conversa; não há conteúdo da mensagem na notificação. Marcar notificação não marca automaticamente conversa. Sem push, notificações na tela bloqueada, E2EE, entrega garantida, presença ou digitação. Sem testes em dispositivo real.

## Perfis e privacidade

Edição de nome e biografia por identidade, com visibilidade da biografia desligada por padrão (migração 006). Consulta de perfil por ID exato e lote de até 20 IDs para nomes em feed, comentários, grupos e conversas. O Social Service exige autorização e verifica bloqueio bilateral por conta; Identity retorna apenas perfis ativos de contas verificadas não suspensas. Não retorna slot, e-mail, ID interno, vínculos ou lista de aliases. A consulta não permite busca geral. Nome é visível a contas autorizadas que conhecem o ID; a opção de privacidade afeta apenas a biografia. Denúncia de perfil inclui apenas nome e biografia visível. Exclusão alternativa mantém ID histórico e conteúdo anterior, sem reutilização; preferência volta ao público quando necessário. Avatares e capas permanecem indisponíveis, sem upload. Nomes são enriquecidos por tela sem cache persistente; dados já exibidos podem permanecer até atualização. Ainda não há diretório de usuários, histórico de bloqueios, nem garantia de anonimato contra correlações feitas pelo próprio usuário. Teste em dispositivo pendente.

## Central privada de mídias

A central Minhas mídias consulta capacidades e inventário do perfil ativo, incluindo fila, processamento, classificação, tamanho/dimensões quando disponíveis e ID. Não exibe arquivo, miniatura ou texto de terceiros. Seleção Android pelo file_selector, JPEG/PNG até 8 MiB, MP4 até 32 MiB; confere assinatura preliminar e tamanho, não substitui validação do servidor. Só em debug com --dart-define=LAHOS_MEDIA_DEV=true e servidor não produtivo com ALLOW_CLASSIFICATION_DEV=true. Use exclusivamente arquivos sintéticos de teste sem dados pessoais, não contas ou conteúdo reais. Não habilite as flags em servidor público. Após retornar do seletor, a sessão deve voltar ao primeiro plano, confirmar autorização e manter a mesma identidade; se a tela for remontada, abra Minhas mídias novamente para conferir a seleção. Arquivo selecionado fica em memória até descarte/envio ou perda de autorização. O seletor do sistema/plugin pode usar cache temporário nativo, não há garantia de limpeza física. Antes de enviar, consulta novamente capacidades e exige confirmação explícita. Sem reenvio automático após timeout; consulte o inventário. Produção não aceita upload nesta fase. Nenhuma rota de classificação, publicação, reprodução, avatar ou capa foi habilitada no Flutter; dependem de mecanismos de segurança reais. Sem exclusão de asset/GC por enquanto. Atualização de estado manual, não há progresso percentual de processamento.

O cliente de teste só aceita upload quando o Gateway aponta para localhost, 127.0.0.1 ou 10.0.2.2. Um ambiente remoto de teste deve ser acessado por túnel local, não diretamente pela internet.


## APK de desenvolvimento (Windows / Android)

O workflow Lahos App CI em main compila um APK debug após análise e testes, verifica a assinatura debug, integridade do ZIP, package ID e flag debuggable. Se o job concluir com sucesso, baixe o artefato **lahos-android-local-debug** na página da execução em GitHub Actions. O ZIP contém o APK universal, SHA256SUMS, metadados Android, BUILD.txt com commit exato e pubspec.lock resolvido naquele build. Retenção configurada em 14 dias; não é uma release pública. A assinatura debug é efêmera no runner: builds diferentes podem exigir desinstalar a versão anterior (apaga dados locais). Não substitua uma instalação de produção. O aplicativo aparece como Lahos Dev. Backup Android desativado no manifesto.

No PC Windows, instale Android SDK Platform-Tools, habilite depuração USB no aparelho e autorize o computador. Extraia o ZIP. No PowerShell, na pasta extraída:

```powershell
Get-FileHash .\lahos-local-debug.apk -Algorithm SHA256
adb devices
adb reverse tcp:4100 tcp:4100
adb install -r .\lahos-local-debug.apk
```

Compare o hash com SHA256SUMS. Se o Gateway estiver na outra máquina Linux, mantenha uma sessão SSH aberta no PC (substitua usuário/endereço pelos seus valores):

```powershell
ssh -N -L 4100:127.0.0.1:4100 usuario@IP_DO_SERVIDOR
```

Em outro terminal, teste antes de abrir o app: curl.exe http://127.0.0.1:4100/v1/health. Abra Lahos Dev, use Testar conexão e depois teste cadastro/login com dados sintéticos. Não envie documentos, dados de pessoas ou arquivos reais. O APK CI aponta apenas para 127.0.0.1:4100, com mídia desabilitada, sem senha ou chave embutida. O servidor permanece com verificação de maioridade obrigatória; sem provedor, a conta real não pode navegar nas áreas sociais. Os testes automatizados usam mocks, não liberam a conta nem alteram o backend. Não habilite bypass de produção. Não compartilhe o debug APK publicamente. Se precisar reinstalar após mudança de certificado, confirme que deseja apagar dados locais antes de desinstalar.

Ao terminar, remova o redirecionamento com adb reverse --remove tcp:4100 e encerre o túnel SSH. Desative a depuração USB quando não estiver usando.

### Roteiro de validação física

1. Instalação e abertura sem crash.
2. Testar conexão com Gateway ligado e desligado.
3. Cadastro sintético, credencial inválida, login, estado de maioridade, logout.
4. Voltar ao primeiro plano e verificar revalidação de sessão.
5. Para ambientes de teste com fixtures autorizadas, validar navegação Feed/Canais/Chat/Perfil, atualização, paginação e troca de identidade.
6. Confirmar ausência de distribuição de mídia, notificações sensíveis e vazamento de dados entre perfis.

Nenhuma aprovação real de maioridade é feita por esse roteiro. Não existe validação de desempenho ou de hardware físico neste commit. O nome e tema são provisórios.

### Testes de navegação automatizados

Os testes de widgets exercitam a interface em viewport de 390 × 844, com respostas sintéticas locais sem rede: Feed, Canais, Shorts indisponível, Chat, Perfil, troca de identidade, notificações e mídia desabilitada, além da retirada da área social após perda de autorização de maioridade. O diagnóstico de conexão tem testes separados de transporte HTTP (sem credenciais) e feedback visual (sucesso e indisponibilidade), para evitar depender do agendamento de streams na simulação de frames. São testes de interface, não execução em Android nem integração ponta a ponta com um servidor real. A compilação continua condicionada à aprovação de todos os testes.

## Segurança da conta

Sessões ativas e troca de senha acessíveis a contas autenticadas, inclusive aguardando verificação. A tela mostra sessão atual, datas de criação/expiração e permite encerrar outras sessões. Não identifica hardware, localização ou IP. Alteração exige senha atual, confirmação da nova senha e aviso de encerramento de todas as sessões. Após resposta confirmada ou falha ambígua, o cliente limpa a sessão local e pede login novamente; não reenvia automaticamente. Senhas não são armazenadas persistentemente pelo aplicativo. Sem recuperação por e-mail, MFA, refresh token ou armazenamento persistente. Backend requer migração 007. As sessões existentes podem não ter data de criação. Validação física e novo APK pendentes.

### Confirmação de e-mail e recuperação (interface preparada)

O login agora inclui Esqueci minha senha e a central Segurança da conta inclui Confirmar e-mail. As duas telas são informativas, sem campos, sem credenciais e sem acesso à rede; o botão Solicitar código permanece desativado. Não simulam sucesso nem coletam dados. O fluxo futuro exigirá provedor homologado, proteção contra enumeração/abuso, rotas autorizadas no Gateway e validação de entrega. A confirmação de e-mail não altera maioridade. Não há recuperação real habilitada. Teste de widget verifica que a tela de recuperação não dispara requisições e volta ao login.

## Interface MFA (somente testes)

Central de segurança inclui tela TOTP desabilitada no aplicativo normal. O fluxo interno de teste pode ser injetado apenas por Session(enableMfaTest:true) em debug com endereço loopback; main.dart habilita somente com a flag explícita LAHOS_MFA_LAB em debug loopback e Gateway oficial não expõe rotas MFA. Configuração manual de chave, substituição, desativação e login em duas etapas; após confirmação, os códigos são exibidos uma vez, em memória, sem sessão autenticada, sem clipboard e com expiração de cinco minutos. Ao sair do app, o desafio ou códigos são descartados; formulários de gerenciamento são limpos. Não há QR, armazenamento persistente, bloqueio nativo de screenshots ou integração real com um aplicativo autenticador. Use somente fixtures. Perda da resposta de ativação pode deixar o fator ativo sem códigos exibidos; não repetir automaticamente. Ainda não há liberação para produção.

O modo experimental MFA agora pode ser ativado exclusivamente em build debug loopback com LAHOS_MFA_LAB=true e laboratório iniciado com --mfa. A compilação padrão continua desabilitada. Consulte ../../docs/lab-local.md. A chave do autenticador ainda é apresentada manualmente; QR e proteção nativa de tela não implementados.

A CI também oferece uma compilação manual opcional (input mfa_lab_apk) que gera artefato separado e identificado. Não é gerado nas compilações comuns. Consulte o guia do laboratório.

## QR privado e proteção Android

O laboratório MFA renderiza localmente a URI otpauth validada com qr_flutter 4.1.0, sem serviços externos, exportação ou clipboard. A chave manual permanece disponível. O QR e chave são descartados ao sair da tela, ao sair do app ou expirar o prazo de configuração. Para escanear, use um autenticador em outro aparelho; alternar apps no mesmo dispositivo cancela o fluxo por segurança. Ainda não há handoff seguro para um autenticador no mesmo aparelho. O bootstrap Android aplica FLAG_SECURE a toda a MainActivity antes de desenhar a interface, em debug e release: bloqueia capturas e gravações convencionais da janela, inclusive nas áreas sociais e na lista de recentes. Não garante proteção contra câmera externa, dispositivo comprometido ou serviços de acessibilidade. Não é implementado nos outros sistemas. O teste Python valida a alteração idempotente do host gerado; a CI compila Android, mas teste de captura e leitura do QR em aparelho físico ainda pendentes. Host Kotlin personalizado requer revisão explícita, não é sobrescrito.

## Feed progressivo

Lista virtualizada com carregamento próximo ao fim e botão manual, deduplicação, cursor validado, máximo de 20 páginas por visita e pausa automática em página vazia ou erro. Continuação com 429/5xx mantém itens anteriores; refresh ou falha de autorização/ambiguidade limpa a lista. Detalhe mantém o scroll da lista montada; bloqueio, exclusão e alteração de follow invalidam a lista ao voltar. Publicação bem-sucedida é inserida a partir da resposta do servidor, sem recarregar toda a lista já válida. Sem persistência ou cache entre perfis/abas; mudança de perfil e revalidação de maioridade continuam recriando telas. Não é atualização em tempo real nem garantia de que permissões externas não mudaram entre requisições.

Cartões do feed exibem curtidas, estado da curtida da conta, total de comentários ativos e marca de edição. Curtir/descurtir usa o endpoint idempotente e consulta o detalhe para confirmar o estado; edição de texto usa PUT somente do perfil público dono. Menu de opções abre detalhes (denúncia, bloqueio, exclusão e follow já existentes) ou edição. Nenhuma recarga completa após edição/curtida confirmada; falha ambígua oculta os contadores e exige consulta atual antes de repetir. Comentários são totais não removidos, não necessariamente visíveis ao leitor. Sem atualização ao vivo ou histórico de versões.
