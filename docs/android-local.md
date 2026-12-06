# Lahos Dev — instalação local no Windows

O primeiro APK compilado e verificado está no [GitHub Actions, execução 47672713910](https://github.com/SrTristeSad/Lahos/actions/runs/47672713910), commit `91078a3e05f56b7e9d2a19852d312eb89a7b66f5`. A execução aprovou 18 testes, análise estática, build Gradle e assinatura debug. Artefatos de CI expiram após 14 dias; use uma execução bem-sucedida recente se necessário. Baixe somente o artefato `lahos-android-local-debug` do repositório confiável e extraia o ZIP.

## Pré-requisitos

Android SDK Platform-Tools (adb no PATH), PowerShell, aparelho com depuração USB habilitada, computador autorizado no Android, Gateway e Identity rodando localmente ou via túnel. Não é necessário instalar Flutter para usar um APK já compilado.

Se o servidor está em outro computador, mantenha um terminal com túnel SSH:

```powershell
ssh -N -L 4100:127.0.0.1:4100 usuario@IP_DO_SERVIDOR
```

Não exponha a porta 4100 à internet. Verifique no Windows:

```powershell
curl.exe http://127.0.0.1:4100/v1/health
adb devices
```

## Instalação assistida

No checkout atualizado do repositório, execute:

```powershell
.\tools\windows\install-lahos-dev.ps1 -ArtifactFolder "C:\Downloads\lahos-android-local-debug"
```

A pasta deve conter `lahos-local-debug.apk`, `BUILD.txt` e `SHA256SUMS`. Caso haja mais de um dispositivo, forneça `-Serial` com o identificador exibido por `adb devices`. O script confere a integridade contra o manifesto do ZIP e o tipo de build, testa Identity no PC, exige aparelho autorizado e pede confirmação antes de configurar o redirecionamento e instalar. A confirmação permite substituir o mapeamento da porta 4100. O hash do mesmo ZIP não autentica sozinho sua origem; use exclusivamente o artefato GitHub confiável. O script não altera as políticas de execução do Windows, não instala SDK e não desinstala apps. A assinatura debug pode mudar entre builds; se instalação falhar por assinatura, avalie a remoção manual antes (perde dados locais). O script ainda não foi executado em Windows físico.

## Teste no celular

Abra Lahos Dev e pressione **Testar conexão**. Se funcionar, verifique cadastro com dados sintéticos, login, estado de maioridade e logout. Se não funcionar, confira cabo/autorizações USB, túnel SSH e Gateway. Não envie dados reais ou documentos. Sem provedor real de maioridade, uma conta não verificada não pode acessar Feed/Chat/etc. O build não habilita mídia. Os 18 testes são automatizados e usam fixtures, não substituem a validação em aparelho.

Ao terminar, execute `adb -s SERIAL reverse --remove tcp:4100` (substitua SERIAL pelo aparelho), feche o túnel e desative depuração USB quando não precisar dela. Veja [guia de desenvolvimento](../apps/lahos_app/README.md).
