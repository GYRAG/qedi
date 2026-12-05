# Qedi live shopping agent: a Georgian task in, real Claude tool choices, payment on the LOCAL SIMULATOR.
#   .\run-live.ps1 "<task in Georgian>" [--no-alternative] [--model <id>] [--json] [--help]
# Needs ANTHROPIC_API_KEY in this terminal or in a .env file next to this script (a value set in the
# terminal wins). Without a key the script stops; it never runs a scripted model.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

# The agent's packages sit in services/agent/node_modules, or in the root node_modules when the
# repository is installed as an npm workspace. Node finds them in either place.
$sdk = 'node_modules/@anthropic-ai/sdk'
if (-not ((Test-Path (Join-Path $root "services/agent/$sdk")) -or (Test-Path (Join-Path $root $sdk)))) {
    if (Test-Path (Join-Path $root 'package.json')) {
        throw 'Agent packages are missing. Install them once:  npm ci'
    }
    throw 'Agent packages are missing. Install them once:  npm ci --prefix services/agent'
}
$engineDir = Join-Path $root 'services/receipt-engine'
if (Get-Command cargo -ErrorAction SilentlyContinue) {
    Push-Location $engineDir
    try {
        cargo build --locked --offline --quiet
        if ($LASTEXITCODE -ne 0) { throw 'Receipt engine build failed' }
    } finally { Pop-Location }
} elseif (-not (Test-Path (Join-Path $engineDir 'target/debug/qedi-receipt-engine.exe'))) {
    throw 'The receipt engine is not built and cargo is not installed.'
}

$nodeArgs = @('--disable-warning=ExperimentalWarning', '--experimental-strip-types')
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) { $nodeArgs = @("--env-file=$envFile") + $nodeArgs }
node @nodeArgs (Join-Path $root 'integration/live/run.mts') @args
exit $LASTEXITCODE
