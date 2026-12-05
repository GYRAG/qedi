param([switch]$Live)
$ErrorActionPreference = 'Stop'
$launcher = Join-Path $PSScriptRoot 'integration/web/launch.mjs'
$modeArgs = @()
if ($Live) { $modeArgs += '--live' }
Push-Location $PSScriptRoot
try {
    # Validate before installing/building. The Node child loads .env without printing secrets.
    node $launcher @modeArgs --check
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if (-not (Test-Path 'node_modules')) {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    }
    cargo build --locked --manifest-path services/receipt-engine/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw 'Receipt build failed' }
    # Keep the key inside the child environment; never serialize it through stdout or CLI args.
    node $launcher @modeArgs
    exit $LASTEXITCODE
} finally { Pop-Location }
