# Revisão técnica do núcleo Lahos

Escopo desta revisão: leitura de Gateway, transporte de mídia/realtime e operações de senha do Identity; conferência dos resultados recentes de CI. Não equivale a auditoria independente, pentest ou ensaio em hardware.

## Correções nesta etapa

- Gateway JSON: requisições e respostas limitadas, capacidade global/por upstream, cancelamento por desconexão e descarte de respostas de erro/redirecionamento.
- Identity: orçamento compartilhado de duas operações Argon2 simultâneas, sem fila de trabalho nativo adicional.
- Testes automatizados para respostas grandes, saturação, desconexão e liberação de orçamento após falha.

## Pendências antes de exposição pública

| Área | Estado e condição |
| --- | --- |
| Instalação nativa | CI e laboratório descartável existentes; setup/upgrade/restore em servidor físico e teste de falha ainda pendentes |
| Entrada pública | TLS/reverse proxy, limitação por origem e conta, política de abuso, limites de conexões e testes de carga não homologados |
| Identidade | Maioridade externa não integrada; confirmação de e-mail/recuperação e MFA não habilitados em produção |
| Chaves MFA | Rotação, recuperação operacional, backup protegido e reconciliação de estado após restauração pendentes |
| Mídia | Upload sintético e quarentena existentes; classificação efetiva, distribuição pública e retenção pendentes |
| Social | Feed, canais, Shorts, supergrupos e chat possuem base; fluxos de mídia, experiência completa, testes de concorrência e usabilidade pendentes |
| Android | APK debug e testes de widgets; validação física do QR e FLAG_SECURE pendente |
| Dados | Backups atuais não criptografados; restauração deve reconciliar sessões, bloqueios e códigos de uso único |

## Ordem recomendada

Concluir a CI das correções, medir recursos do laboratório em hardware real, validar instalação e restauração e consolidar os fluxos sociais existentes. Não transformar modos experimentais em produção por alteração de flags. Não declarar capacidade de usuários sem medição. Nenhum novo provedor externo ou alteração de infraestrutura pública nesta revisão.

## Benchmark inicial

O laboratório agora possui workload de leitura limitado, relatório JSON de latência/status/throughput, amostragem /proc e estatísticas dos bancos privados. A medição não inclui todos os serviços oficiais ou cargas de escrita/mídia. Resultados de CI são apenas referência do runner; repetir no hardware real antes de definir limites de capacidade.

## Otimização de leitura

Migrações append-only adicionam oito índices específicos: publicações por autor ativo, paginação de canais e rascunhos, associação de perfil a grupos, contagem de respostas aprovadas por pai, pendências por autor e paginação de ambos os participantes de conversas. Não removem índices antigos nem alteram dados. Messenger reúne as duas agregações de respostas em uma subconsulta lateral. Social feed, mensagens de grupos e comentários de canais deduplicam checagens de bloqueio pelo ID público exato dentro da mesma página, sem cache entre requisições e sem fundir perfis alternativos. Falha do Trust continua negando a página inteira. Os testes cobrem consulta repetida, mudança de bloqueio e indisponibilidade. O impacto dos índices depende da distribuição real dos dados; EXPLAIN ANALYZE em volumes maiores e comparações repetidas ainda pendentes. Instalação usa migração offline e backup prévio; índices consomem espaço e trabalho adicional em escritas.
