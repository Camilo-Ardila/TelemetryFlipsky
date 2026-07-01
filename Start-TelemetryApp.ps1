param(
    [switch]$NoBuild
)

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$dockerDesktopPath = "C:\Program Files\Docker\Docker\Docker Desktop.exe"

function Write-Step {
    param([string]$Message)
    Write-Host "[Telemetry] $Message"
}

if (-not (Test-Path -LiteralPath $dockerDesktopPath)) {
    throw "Docker Desktop was not found at $dockerDesktopPath"
}

$dockerDesktopProcess = Get-Process -Name "Docker Desktop" -ErrorAction SilentlyContinue
if (-not $dockerDesktopProcess) {
    Write-Step "Opening Docker Desktop..."
    Start-Process -FilePath $dockerDesktopPath -WindowStyle Hidden
} else {
    Write-Step "Docker Desktop is already running."
}

Write-Step "Waiting for Docker Engine..."
$deadline = (Get-Date).AddMinutes(3)
do {
    docker info *> $null
    if ($LASTEXITCODE -eq 0) {
        break
    }

    if ((Get-Date) -gt $deadline) {
        throw "Docker Engine did not become ready within 3 minutes."
    }

    Start-Sleep -Seconds 3
} while ($true)

Set-Location -LiteralPath $projectRoot

if ($NoBuild) {
    Write-Step "Starting Compose stack without rebuilding..."
    docker compose up -d
} else {
    Write-Step "Building and starting Compose stack..."
    docker compose up -d --build
}

if ($LASTEXITCODE -ne 0) {
    throw "docker compose failed with exit code $LASTEXITCODE"
}

Write-Step "Application is ready:"
Write-Host "  Frontend:      http://localhost:3000"
Write-Host "  Backend:       http://localhost:8080"
Write-Host "  Mongo Express: http://localhost:8081"
