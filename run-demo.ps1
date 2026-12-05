$ErrorActionPreference = 'Stop'
$integrationRoot = $PSScriptRoot
Push-Location (Join-Path $integrationRoot 'services/receipt-engine')
try {
    cargo build --locked --offline
    if ($LASTEXITCODE -ne 0) { throw 'Receipt build failed' }
} finally { Pop-Location }
node --disable-warning=ExperimentalWarning --experimental-strip-types (Join-Path $integrationRoot 'integration/demo.mts')
if ($LASTEXITCODE -ne 0) { throw 'Integration demo failed' }
