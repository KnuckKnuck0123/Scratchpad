param(
    [string]$ComfyRoot = "",
    [switch]$SkipDeps,
    [switch]$NonInteractive
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

Write-Host "=================================================="
Write-Host "  Scratchpad for ComfyUI Desktop - Windows Setup"
Write-Host "=================================================="
Write-Host ""

function Resolve-ComfyRoot([string]$Candidate) {
    if (-not $Candidate) { return $null }
    try {
        $clean = $Candidate.Trim().Trim('"', "'").TrimEnd('\', '/')
        if (-not $clean) { return $null }
        $nested = Join-Path $clean "ComfyUI"
        if ((Test-Path -LiteralPath (Join-Path $nested "main.py") -ErrorAction SilentlyContinue) -or
            (Test-Path -LiteralPath (Join-Path $nested "custom_nodes") -ErrorAction SilentlyContinue)) {
            return (Resolve-Path -LiteralPath $nested).Path
        }
        if ((Test-Path -LiteralPath (Join-Path $clean "main.py") -ErrorAction SilentlyContinue) -or
            (Test-Path -LiteralPath (Join-Path $clean "custom_nodes") -ErrorAction SilentlyContinue)) {
            return (Resolve-Path -LiteralPath $clean).Path
        }
    } catch {}
    return $null
}

function Find-DesktopV2Candidates {
    $results = @()
    foreach ($base in @($env:APPDATA, $env:LOCALAPPDATA)) {
        if (-not $base) { continue }
        try {
            $v2Dir = Join-Path $base "Comfy Desktop"
            $instFile = Join-Path $v2Dir "installations.json"
            if (-not (Test-Path -LiteralPath $instFile -ErrorAction SilentlyContinue)) { continue }
            $activeId = $null
            $lastFile = Join-Path $v2Dir "last-session.json"
            if (Test-Path -LiteralPath $lastFile -ErrorAction SilentlyContinue) {
                $sess = Get-Content -Raw -LiteralPath $lastFile | ConvertFrom-Json
                if ($sess.installationId) { $activeId = [string]$sess.installationId }
            }
            $entries = @(Get-Content -Raw -LiteralPath $instFile | ConvertFrom-Json)
            $local = @(
                $entries | Where-Object {
                    $_ -and $_.sourceId -ne "cloud" -and ($_.status -eq $null -or $_.status -eq "installed")
                }
            )
            $sorted = $local | Sort-Object -Descending -Property `
                @{ Expression = { $_.id -eq $activeId } }, `
                @{ Expression = { if ($_.lastLaunchedAt) { [double]$_.lastLaunchedAt } else { 0 } } }
            foreach ($item in $sorted) {
                if ($item.adoptedBaseDir) { $results += [string]$item.adoptedBaseDir }
                if ($item.installPath) { $results += [string]$item.installPath }
            }
        } catch {}
    }
    return $results
}

function Find-DesktopV1Candidates {
    $results = @()
    foreach ($base in @($env:APPDATA, $env:LOCALAPPDATA)) {
        if (-not $base) { continue }
        try {
            $cfg = Join-Path $base "ComfyUI\config.json"
            if (Test-Path -LiteralPath $cfg -ErrorAction SilentlyContinue) {
                $json = Get-Content -Raw -LiteralPath $cfg | ConvertFrom-Json
                if ($json.basePath) { $results += [string]$json.basePath }
            }
        } catch {}
    }
    return $results
}

$resolvedRoot = Resolve-ComfyRoot $ComfyRoot

if (-not $resolvedRoot) {
    $candidates = @()
    $candidates += Find-DesktopV2Candidates
    $candidates += Find-DesktopV1Candidates
    $candidates += @(
        (Join-Path $env:USERPROFILE "Documents\ComfyUI-Installs\Comfy"),
        (Join-Path $env:USERPROFILE "Documents\ComfyUI"),
        (Join-Path $env:USERPROFILE "ComfyUI")
    )
    if ($env:LOCALAPPDATA) {
        $candidates += (Join-Path $env:LOCALAPPDATA "Programs\@comfyorgcomfyui-electron\resources\ComfyUI")
    }
    foreach ($cand in $candidates) {
        $resolvedRoot = Resolve-ComfyRoot $cand
        if ($resolvedRoot) { break }
    }
}

while (-not $resolvedRoot) {
    if ($NonInteractive) {
        Write-Error "Could not auto-detect your ComfyUI folder. Pass -ComfyRoot <path>."
        exit 1
    }
    Write-Host "Could not auto-detect your ComfyUI folder."
    Write-Host "Tip: Drag and drop your ComfyUI folder into this window and press Enter."
    $entered = Read-Host "ComfyUI folder path"
    $resolvedRoot = Resolve-ComfyRoot $entered
    if (-not $resolvedRoot) {
        Write-Host ""
        Write-Host "[ERROR] Folder does not look like a ComfyUI install (missing main.py or custom_nodes)." -ForegroundColor Red
    }
}

Write-Host "Found ComfyUI folder: $resolvedRoot"

$parentRoot = Split-Path -Parent $resolvedRoot
$pyCandidates = @(
    (Join-Path $resolvedRoot ".venv\Scripts\python.exe"),
    (Join-Path $parentRoot ".venv\Scripts\python.exe"),
    (Join-Path $parentRoot "python_embeded\python.exe"),
    (Join-Path $parentRoot "standalone-env\python.exe")
)
$pyExe = $null
foreach ($cand in $pyCandidates) {
    if (Test-Path -LiteralPath $cand -ErrorAction SilentlyContinue) {
        $pyExe = $cand
        break
    }
}

if (-not $pyExe) {
    Write-Host ""
    Write-Host "[ERROR] Could not locate ComfyUI's Python executable under $resolvedRoot\.venv." -ForegroundColor Red
    Write-Host "Please launch ComfyUI Desktop once first so it finishes initializing Python."
    exit 1
}

Write-Host "Using Python: $pyExe"

if (-not $SkipDeps) {
    Write-Host "Installing dependencies (fal-client, certifi)..."
    $uvCandidates = @(
        (Join-Path $parentRoot "standalone-env\uv.exe"),
        (Join-Path $resolvedRoot "standalone-env\uv.exe")
    )
    $pathUv = Get-Command uv -ErrorAction SilentlyContinue
    if ($pathUv) { $uvCandidates += $pathUv.Source }
    if ($env:LOCALAPPDATA) {
        $programs = Join-Path $env:LOCALAPPDATA "Programs"
        $uvCandidates += @(
            (Join-Path $programs "Comfy Desktop\resources\bootstrap-python\Scripts\uv.exe"),
            (Join-Path $programs "Comfy Desktop\resources\uv\win\uv.exe"),
            (Join-Path $programs "@comfyorgcomfyui-electron\resources\uv\win\uv.exe")
        )
    }
    $uvExe = $null
    foreach ($cand in $uvCandidates) {
        if ($cand -and (Test-Path -LiteralPath $cand -ErrorAction SilentlyContinue)) {
            $uvExe = $cand
            break
        }
    }

    $reqPath = Join-Path $RepoRoot "requirements.txt"
    if ($uvExe) {
        Write-Host "Using uv: $uvExe"
        & $uvExe pip install --python $pyExe -r $reqPath
    } else {
        & $pyExe -m pip install -r $reqPath
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERROR] Dependency installation failed." -ForegroundColor Red
        exit 1
    }
}

Write-Host "Installing Scratchpad into $(Join-Path $resolvedRoot 'custom_nodes\scratchpad')..."
$installerPy = Join-Path $RepoRoot "tools\install_studio.py"
& $pyExe $installerPy --comfy-root $resolvedRoot --verify
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Scratchpad installation or verification failed." -ForegroundColor Red
    exit 1
}

Write-Host ""
Write-Host "=================================================="
Write-Host "  Scratchpad installed cleanly!"
Write-Host "  1. Restart ComfyUI Desktop"
Write-Host "  2. Click 'Scratchpad' -> 'Open Scratchpad'"
Write-Host "  3. Connect your Fal key in Settings"
Write-Host "=================================================="
Write-Host ""
