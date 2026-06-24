param(
    [string]$Entrada = "C:\Users\comer\Downloads\PLANILHA ENTRADA AMOSTRAS (3).xlsx",
    [string]$Servicos = "",
    [string]$Abas = "",
    [string]$TipoPadrao = "Solo",
    [string]$ServicoPadrao = "",
    [string]$ConvenioPadrao = "Nenhum",
    [string]$NomePadrao = "Amostra",
    [ValidateSet("agrupar", "individual")]
    [string]$Modo = "agrupar",
    [string]$Url = "https://sistema.soloecia.com.br/pedido",
    [int]$Limite = 0,
    [int]$Inicio = 1,
    [int]$SlowMo = 80,
    [switch]$SomentePreparar,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = "C:\Users\comer\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
$PythonPackages = "C:\Users\comer\.cache\codex-runtimes\codex-primary-runtime\dependencies\python"
$NodeExe = "C:\Users\comer\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
$NodeModules = "C:\Users\comer\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules"

if (-not (Test-Path $PythonExe)) {
    $PythonExe = "python"
}

if (-not (Test-Path $NodeExe)) {
    $NodeExe = "node"
}

if (Test-Path $PythonPackages) {
    $env:PYTHONPATH = "$PythonPackages;$env:PYTHONPATH"
}

if (Test-Path $NodeModules) {
    $env:NODE_PATH = "$NodeModules;$env:NODE_PATH"
}

$DadosJson = Join-Path $Here "amostras_preparadas.json"
$DadosCsv = Join-Path $Here "amostras_preparadas.csv"
$Preparador = Join-Path $Here "preparar_amostras.py"
$Bot = Join-Path $Here "bot_pedido.js"
$Config = Join-Path $Here "config.exemplo.json"

if (-not $Servicos.Trim()) {
    $ServicosEncontrados = Get-ChildItem -Path "C:\Users\comer\OneDrive\Documentos" -Filter "Servi*.xlsx" -ErrorAction SilentlyContinue
    if ($ServicosEncontrados.Count -gt 0) {
        $Servicos = $ServicosEncontrados[0].FullName
    }
}

if (-not $Servicos.Trim()) {
    throw "Informe -Servicos com o caminho da planilha de servicos."
}

$prepArgs = @(
    $Preparador,
    "--entrada", $Entrada,
    "--servicos", $Servicos,
    "--saida-json", $DadosJson,
    "--saida-csv", $DadosCsv,
    "--tipo-padrao", $TipoPadrao,
    "--convenio-padrao", $ConvenioPadrao,
    "--nome-padrao", $NomePadrao,
    "--modo", $Modo
)

if ($ServicoPadrao.Trim()) {
    $prepArgs += @("--servico-padrao", $ServicoPadrao)
}

if ($Abas.Trim()) {
    $prepArgs += @("--abas", $Abas)
}

if ($Limite -gt 0) {
    $prepArgs += @("--limite", [string]$Limite)
}

Write-Host "Preparando amostras da planilha..."
& $PythonExe @prepArgs

if ($LASTEXITCODE -ne 0) {
    throw "Falha ao preparar a planilha."
}

Write-Host ""
Write-Host "Confira a previa antes de rodar o bot:"
Write-Host $DadosCsv

if ($SomentePreparar) {
    Write-Host ""
    Write-Host "Somente preparacao concluida. O navegador nao foi aberto."
    exit 0
}

$botArgs = @(
    $Bot,
    "--dados", $DadosJson,
    "--url", $Url,
    "--config", $Config,
    "--inicio", [string]$Inicio,
    "--slow-mo", [string]$SlowMo
)

if ($DryRun) {
    $botArgs += "--dry-run"
}

Write-Host ""
Write-Host "Abrindo bot..."
& $NodeExe @botArgs
