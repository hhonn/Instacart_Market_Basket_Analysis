[CmdletBinding()]
param(
    [string]$HostName = "0.0.0.0",
    [int]$Port = 8000,
    [string]$CondaEnv = "lawbot",
    [switch]$Reload
)

$targetScript = Join-Path $PSScriptRoot "backend\run_backend.ps1"
if (-not (Test-Path $targetScript)) {
    throw "Cannot find backend runner script at: $targetScript"
}

& $targetScript @PSBoundParameters
exit $LASTEXITCODE
