# Lahos App — edição comum

Base Flutter/Dart para Android, ligada ao Gateway real. Cadastro, login/logout, estado de maioridade, navegação, listas reais de feed, canais, supergrupos e conversas, criação de perfis alternativos e preferência de interação. Sem publicação, mensagens abertas, player, notificações ou nomes de terceiros (a API atual retorna IDs). Shorts indisponível. Sem modo restrito. Sem provedor real de maioridade: contas não verificadas não chegam à área social. Não use dados reais. Testes usam respostas sintéticas, nunca aprovam contas reais.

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

HTTP somente em debug com opt-in e host local. Release exige HTTPS e não há domínio configurado. Não coloque segredos em dart-define. Não há APK publicado, assinatura, Google Play, iOS ou web. CI gera host descartável, analisa e testa Dart; ainda não compila APK nem certifica dispositivo real. Dependências não estão travadas por lockfile. Interface e tema são provisórios.

## Feed de texto

Perfil público publica texto (até 5000 caracteres), consulta Todos/Seguindo e segue/deixa de seguir; perfis alternativos curtem e comentam (até 2000 caracteres). O detalhe usa contagens reais da API, pagina comentários, permite denúncias de posts/comentários, exclusão de conteúdo próprio e bloqueio de conta pelo ID de perfil; desbloqueio por ID exato. Nomes de outros usuários e avatares reais ainda não são retornados pela API; a interface mostra ID e ícone genérico. Sem upload, player, edição ou busca de usuários. Não reenvia publicações automaticamente após timeout; atualize antes de repetir (não há idempotência de publicação). Denúncias são aceitas com 202 e não implicam decisão automática. Testes MockClient verificam rotas, identidade selecionada e acesso negado; nenhum bypass de maioridade real.

## Canais

Criação dos três formatos, listagem paginada, detalhes, inscrições e seções próprias. Timeline tradicional e Comunidade de canais de vídeo permitem texto pelo proprietário. Curtidas e comentários usam a identidade selecionada e as contagens reais da API. Denúncias de canal, publicação textual e comentário; exclusão pelo proprietário ou autor conforme API. Proprietário pode consultar/excluir rascunhos existentes e aplicar/revogar banimento por ID de comentário. Sem busca de canais próprios, edição de canal, lista de banimentos, publicação/reprodução de mídia ou Shorts funcional. Não há contorno das flags de segurança; arquivos e vídeos ficam indisponíveis. As informações de administração vêm do canManage do servidor, não de inferência sobre perfis. Consulte o estado antes de repetir criação/publicação após falha de resposta.

## Messenger

Conversas privadas por ID de perfil, histórico paginado por sequência bigint, envio de texto e marcação explícita de leitura. Supergrupos: criação, entrada por ID, saída para membros, apresentação e aprovação, mensagens de texto, respostas de um nível, curtidas, denúncias, destaques do servidor, pendências pessoais, coleções com filtros e configurações. Proprietário/admin moderam apresentações e mensagens; proprietário altera cargos e banimentos por ID de perfil. O servidor decide participação e permissões. A identidade ativa é exibida e a troca de perfil remonta as telas. Coleções de mídia podem ser definidas, mas arquivos e mensagens de mídia não são exibidos. Atualização manual, sem WebSocket no app, notificações push, criptografia ponta a ponta, descoberta de grupos ou denúncia de conversa privada (rota ainda ausente). Não há reenvio automático após timeout; confira o histórico. Testes de contrato simulam respostas sem alterar a segurança do backend. APK e teste físico continuam pendentes.

## Tempo real e notificações

WebSocket nativo Android, rota /v1/messenger/realtime, autenticação na primeira mensagem com o token da sessão e o perfil ativo; nenhuma credencial na URL. TLS obrigatório em release; WS somente no loopback de debug autorizado. Eventos são avisos de alteração, sem texto ou mídia. O cliente recarrega via HTTP autenticado, agrupa avisos em 750 ms, reconecta com backoff de 2 a 60 segundos mais jitter e consulta novamente a cada 45 segundos nas telas relevantes em primeiro plano. Não é garantia de entrega. Ao sair do app, trocar perfil ou perder autorização, fecha a conexão; ao voltar verifica maioridade antes de conectar novamente. Uma inscrição de grupo por conexão; ao mudar grupo abre nova conexão. Histórico paginado suspende atualização automática para não perder a posição. Configurações, filas de moderação e coleções administrativas continuam com atualização manual. Notificações privadas paginadas, filtro de não lidas, marcação explícita e abertura de conversa; não há conteúdo da mensagem na notificação. Marcar notificação não marca automaticamente conversa. Sem push, notificações na tela bloqueada, E2EE, entrega garantida, presença ou digitação. Sem testes em dispositivo real.

## Perfis e privacidade

Edição de nome e biografia por identidade, com visibilidade da biografia desligada por padrão (migração 006). Consulta de perfil por ID exato e lote de até 20 IDs para nomes em feed, comentários, grupos e conversas. O Social Service exige autorização e verifica bloqueio bilateral por conta; Identity retorna apenas perfis ativos de contas verificadas não suspensas. Não retorna slot, e-mail, ID interno, vínculos ou lista de aliases. A consulta não permite busca geral. Nome é visível a contas autorizadas que conhecem o ID; a opção de privacidade afeta apenas a biografia. Denúncia de perfil inclui apenas nome e biografia visível. Exclusão alternativa mantém ID histórico e conteúdo anterior, sem reutilização; preferência volta ao público quando necessário. Avatares e capas permanecem indisponíveis, sem upload. Nomes são enriquecidos por tela sem cache persistente; dados já exibidos podem permanecer até atualização. Ainda não há diretório de usuários, histórico de bloqueios, nem garantia de anonimato contra correlações feitas pelo próprio usuário. Testes em dispositivo e APK pendentes.

## Central privada de mídias

A central Minhas mídias consulta capacidades e inventário do perfil ativo, incluindo fila, processamento, classificação, tamanho/dimensões quando disponíveis e ID. Não exibe arquivo, miniatura ou texto de terceiros. Seleção Android pelo file_selector, JPEG/PNG até 8 MiB, MP4 até 32 MiB; confere assinatura preliminar e tamanho, não substitui validação do servidor. Só em debug com --dart-define=LAHOS_MEDIA_DEV=true e servidor não produtivo com ALLOW_CLASSIFICATION_DEV=true. Use exclusivamente arquivos sintéticos de teste sem dados pessoais, não contas ou conteúdo reais. Não habilite as flags em servidor público. Após retornar do seletor, a sessão deve voltar ao primeiro plano, confirmar autorização e manter a mesma identidade; se a tela for remontada, abra Minhas mídias novamente para conferir a seleção. Arquivo selecionado fica em memória até descarte/envio ou perda de autorização. O seletor do sistema/plugin pode usar cache temporário nativo, não há garantia de limpeza física. Antes de enviar, consulta novamente capacidades e exige confirmação explícita. Sem reenvio automático após timeout; consulte o inventário. Produção não aceita upload nesta fase. Nenhuma rota de classificação, publicação, reprodução, avatar ou capa foi habilitada no Flutter; dependem de mecanismos de segurança reais. Sem exclusão de asset/GC por enquanto. Atualização de estado manual, não há progresso percentual de processamento.

O cliente de teste só aceita upload quando o Gateway aponta para localhost, 127.0.0.1 ou 10.0.2.2. Um ambiente remoto de teste deve ser acessado por túnel local, não diretamente pela internet.
