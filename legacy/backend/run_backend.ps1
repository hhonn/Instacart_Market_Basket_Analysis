param(
    [string]$HostName = "0.0.0.0",
    [int]$Port = 8000,
    [string]$CondaEnv = "lawbot",
    [switch]$Reload
)

function Import-DotEnv {
    param(
        [string]$FilePath
    )

    if (-not (Test-Path $FilePath)) {
        return
    }

    Get-Content -Path $FilePath | ForEach-Object {
        $line = $_.Trim()
        if (-not $line -or $line.StartsWith("#")) {
            return
        }

        $parts = $line -split "=", 2
        if ($parts.Count -ne 2) {
            return
        }

        $name = $parts[0].Trim()
        $value = $parts[1].Trim()

        if (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'"))) {
            $value = $value.Substring(1, $value.Length - 2)
        }

        if ($name) {
            Set-Item -Path ("Env:" + $name) -Value $value
        }
    }
}

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Import-DotEnv -FilePath (Join-Path $PSScriptRoot ".env")

$activeEnvPython = $null
$pythonExe = $null
$condaExe = Get-Command conda -ErrorAction SilentlyContinue

if ($env:CONDA_PREFIX) {
    $candidate = Join-Path $env:CONDA_PREFIX "python.exe"
    if (Test-Path $candidate) {
        $activeEnvPython = $candidate
    }
}

$uvicornArgs = @(
    "-m", "uvicorn", "app.main:app",
    "--host", $HostName,
    "--port", $Port.ToString()
)

if ($Reload.IsPresent) {
    $uvicornArgs += "--reload"
}

Push-Location $PSScriptRoot
try {
    if ($activeEnvPython) {
        $pythonExe = $activeEnvPython
        Write-Host "Starting backend with: $pythonExe"
        & $pythonExe @uvicornArgs
        exit $LASTEXITCODE
    }

    if ($CondaEnv -and $condaExe) {
        $condaArgs = @("run", "-n", $CondaEnv, "python") + $uvicornArgs
        Write-Host "Starting backend with conda environment: $CondaEnv"
        & $condaExe.Source @condaArgs
        exit $LASTEXITCODE
    }

    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if ($pythonCmd) {
        $pythonExe = $pythonCmd.Source
        Write-Host "Starting backend with: $pythonExe"
        & $pythonExe @uvicornArgs
        exit $LASTEXITCODE
    }

    throw "Python executable not found. Activate your environment first or install Conda."
}
finally {
    Pop-Location
}
