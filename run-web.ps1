param([switch]$Live)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    if (-not (Test-Path 'node_modules')) {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    }
    cargo build --locked --manifest-path services/receipt-engine/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw 'Receipt build failed' }
    if ($Live) {
        if (-not $env:ANTHROPIC_API_KEY) { throw 'Set ANTHROPIC_API_KEY in this terminal for -Live. Default mode is an explicit offline fixture.' }
        npm run dev:live
    } else { npm run dev }
} finally { Pop-Location }
