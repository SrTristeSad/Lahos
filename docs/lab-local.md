# Laboratório nativo do Lahos

Ambiente descartável para teste de integração e teste manual no Android. Não utiliza /opt/lahos, /etc/lahos, PostgreSQL da instalação oficial ou dados reais. Executado por usuário Linux comum, sem Docker, sem sudo no script. Usa PostgreSQL 16 temporário, socket privado, credenciais distintas, nove serviços no loopback (44100–44108), banco na porta 44110. Não inicia Admin nem Media Worker: esta etapa testa texto e metadados. Nunca expor o laboratório à internet, não utilizar dados reais.

## Preparar

Em um checkout confiável e atualizado, com Node.js 22+, npm, Python 3 e PostgreSQL 16 instalados:

```sh
for service in identity trust media social channels notifications messenger discovery gateway; do
  (cd "services/$service" && npm install) || break
done
(cd services/identity && npm run build)
python3 scripts/lahos_lab.py
```

O script testa saúde, cadastro e login sintéticos, rejeição antes da maioridade, verificação pelo contrato interno de teste com chave aleatória do laboratório, isolamento de perfis, Feed, inscrição e comunidade, supergrupo e respostas, mensagens privadas, outbox/notificações, bloqueio de mídia, bloqueios por conta e logout. As flags de bypass permanecem falsas. A chave do provedor sintético não é entregue ao aplicativo nem à instalação principal. Nenhum usuário real é verificado.

## Teste manual com o APK existente

Para manter o laboratório aberto em uma sessão SSH interativa no servidor, execute `python3 scripts/lahos_lab.py --serve`. Após os testes, aparecem dois logins fictícios com senhas aleatórias. Mantenha o processo aberto durante o teste; o encerramento remove bancos e arquivos temporários. No Windows, em outro terminal, redirecione a porta esperada pelo APK para o laboratório:

```powershell
ssh -N -L 4100:127.0.0.1:44100 usuario@IP_DO_SERVIDOR
```

Use o APK Lahos Dev já compilado e o script de instalação do [guia Android](android-local.md). Confirme que o túnel aponta para 44100, não para o Gateway oficial. Abra o app, escolha Testar conexão e entre com um dos logins sintéticos exibidos no terminal do laboratório. Teste os dados preparados. O laboratório permanece isolado em loopback; não encaminhe PostgreSQL, serviços internos ou chaves. Ao terminar, encerre o túnel, remova adb reverse e use Ctrl+C no laboratório.

O script tenta finalizar os processos e parar PostgreSQL antes de remover o diretório temporário. Se não conseguir confirmar a parada, preserva o diretório privado e informa o caminho. Interrupção forçada, queda de energia ou kill -9 podem deixar processos/arquivos; não remova diretórios de dados com servidor ativo. Não é um instalador de produção. Não garante isolamento contra outros processos privilegiados do mesmo host. Use em máquina de desenvolvimento confiável. Os testes de integração ainda não substituem teste físico, provedor real de maioridade ou homologação de produção.

## Laboratório 2FA (opcional)

Execute `python3 scripts/lahos_lab.py --mfa` para validar o fluxo ponta a ponta por Gateway, Identity e PostgreSQL descartável. Com `--mfa --serve`, as duas contas sintéticas normais ficam disponíveis para configurar o autenticador manualmente. O Gateway exige NODE_ENV=test, bind 127.0.0.1:44100 e Identity 127.0.0.1:44101 para encaminhar exatamente as rotas MFA. O Identity recebe chaves aleatórias exclusivas do laboratório. Nenhuma mudança no ambiente oficial, sem envio de e-mails e sem portas públicas. Sem --mfa, o Gateway retorna 404 para essas rotas.

Para teste manual, compile uma variante **exclusivamente local** do app (não use conta real):

```sh
cd apps/lahos_app
python3 tool/bootstrap_android.py
flutter pub get
flutter build apk --debug --dart-define=LAHOS_API_URL=http://127.0.0.1:4100 --dart-define=LAHOS_ALLOW_LOCAL_HTTP=true --dart-define=LAHOS_MFA_LAB=true --dart-define=LAHOS_MEDIA_DEV=false
```

O APK comum da CI continua sem a flag MFA. Use o túnel SSH para 44100 e adb reverse conforme o guia Android. Abra Segurança da conta > Autenticação em dois fatores e use um autenticador com a chave manual exibida. Não registre essa chave em conta real. Ao encerrar o laboratório, remova a entrada fictícia do autenticador. Não há integração QR ou bloqueio nativo de captura de tela ainda. A CI verifica APIs e widgets; não substitui teste físico. 

Alternativamente, no GitHub Actions > Lahos App CI > Run workflow, selecione main e marque mfa_lab_apk. O artefato separado `lahos-android-mfa-lab-debug` será produzido apenas após análise, testes e verificação de assinatura. Use o APK `lahos-mfa-lab-debug.apk`, confira SHA256SUMS e instale manualmente com adb install -r; o instalador Windows existente foi feito para o APK comum, não para esta variante. Ambos usam o mesmo identificador de pacote; não são instalações paralelas e diferenças de assinatura podem impedir atualização. Nunca desinstale uma versão com dados reais para testar. A variante não é um APK de produção.

### QR e privacidade

O aplicativo experimental renderiza QR privado sem rede e mantém alternativa manual. Use outro aparelho autenticador: sair do Lahos limpa a configuração temporária. O host Android usa FLAG_SECURE em toda a janela, também no APK comum; capturas e gravações usuais ficam bloqueadas. Leitura do QR e proteção real de captura precisam ser testadas em aparelho físico.

## Benchmark sintético

Execute `python3 scripts/lahos_lab.py --benchmark --requests 240 --workers 4 --benchmark-output benchmark-4.json` como usuário Linux comum. O laboratório cria duas contas e vinte publicações sintéticas, aquece oito rotas de leitura e mede latência P50/P95/P99, status HTTP, throughput, RSS amostrado por processo, CPU por núcleo lógico e tamanho/conexões dos bancos. Limites: 8–2048 requisições, 1–32 workers, sem URL externa configurável. O arquivo é exclusivo (não sobrescreve existentes), sem tokens, conteúdo ou identificadores de contas. O teste falha se houver respostas diferentes de 200, preservando o relatório antes da limpeza. Compare execuções separadas com 1, 4, 8 e 16 workers, sem extrapolar capacidade real. PostgreSQL RSS soma processos e pode duplicar memória compartilhada; CPU é aproximada por amostragem. Não mede mídia, WebSocket, admin, Mail, TLS de produção, gravações concorrentes ou uso real. CI roda 120 requisições com quatro workers e publica relatório, sem metas absolutas de latência.

Oito rotas medidas: perfis, feed geral, feed seguindo, canais, capacidades de mídia, grupos, mensagens diretas e notificações. O feed de Shorts não participa porque a publicação de mídia permanece desabilitada.

## Cenário de paginação do feed

`python3 scripts/lahos_lab.py --feed-scenario 240` cria três contas sintéticas e 40–1000 publicações pelas APIs reais (240 no exemplo). Verifica paginação sem duplicatas, remoção de publicação, bloqueio de um autor, desbloqueio e páginas vazias quando todos os autores estão bloqueados. Percorre o cursor até o fim mesmo em páginas vazias. Relata páginas, itens e tempo de leitura sem conteúdo, IDs ou credenciais. Pode combinar com --benchmark: a medição padrão roda primeiro para preservar comparabilidade; o cenário maior roda depois. Não usa dados reais nem habilita mídia. A CI utiliza 120 publicações adicionais. Não mede capacidade máxima nem simula concorrência de escrita.
