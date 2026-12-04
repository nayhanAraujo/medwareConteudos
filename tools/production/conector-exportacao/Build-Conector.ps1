#requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$OutputDirectory,
    [Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Versao,
    [string]$CertificadoThumbprint,
    [string]$SignTool = 'signtool.exe',
    [string]$TimestampUrl = 'http://timestamp.digicert.com',
    [switch]$PilotoSemAssinatura
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $PilotoSemAssinatura -and [string]::IsNullOrWhiteSpace($CertificadoThumbprint)) {
    throw 'Informe o certificado de distribuição ou use -PilotoSemAssinatura para um pacote de teste.'
}
$repo = (Resolve-Path "$PSScriptRoot/../../..").Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Use uma pasta de saída que ainda não existe.' }
$stage = Join-Path ([IO.Path]::GetTempPath()) ("mdw-conector-build-" + [Guid]::NewGuid().ToString('N'))
$publish = Join-Path $stage 'publish'
$setup = Join-Path $stage 'msi'
function Invoke-Checked([string]$Command, [string[]]$Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command falhou com código $LASTEXITCODE. Pasta de build: $stage" }
}
function Sign-Artifact([string]$Path) {
    if ($PilotoSemAssinatura) { return }
    Invoke-Checked $SignTool @('sign','/fd','SHA256','/sha1',$CertificadoThumbprint,'/tr',$TimestampUrl,'/td','SHA256',$Path)
    Invoke-Checked $SignTool @('verify','/pa',$Path)
}
Invoke-Checked dotnet @('publish',"$repo/backend/MdwConteudos.ConectorExportacao/MdwConteudos.ConectorExportacao.csproj",'-c','Release',
    '-r','win-x64','--self-contained','true','-p:PublishSingleFile=true','-p:IncludeNativeLibrariesForSelfExtract=true',
    "-p:Version=$Versao",'-o',$publish)
Sign-Artifact (Join-Path $publish 'MdwConteudos.ConectorExportacao.exe')
Invoke-Checked dotnet @('build',"$PSScriptRoot/Conector.wixproj",'-c','Release',
    "-p:Versao=$Versao","-p:Publicacao=$publish",'-o',$setup)
$msi = Join-Path $setup 'MdwConteudos.ConectorExportacao.msi'
Sign-Artifact $msi
New-Item -ItemType Directory -Path $output | Out-Null
$suffix = if ($PilotoSemAssinatura) { '-piloto-sem-assinatura' } else { '' }
$artefato = Join-Path $output "MdwConteudos.ConectorExportacao-$Versao$suffix.msi"
Copy-Item -LiteralPath $msi -Destination $artefato
(Get-FileHash -LiteralPath $artefato -Algorithm SHA256).Hash | Set-Content -LiteralPath "$artefato.sha256" -Encoding ascii
Write-Host "Pacote gerado: $artefato"
