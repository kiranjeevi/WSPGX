# generate-goldens.ps1
# ---------------------
# Helper for producing golden .OUT / .EDT files from CivilDesign wspgw.exe.
#
# NOTE: wspgw.exe is CivilDesign's PROPRIETARY software, licensed separately and
# NOT distributed with this project. This script is a local-only dev convenience.
# Do not commit wspgw.exe or any of its outputs. The authoritative open-source
# spec for this project is the LA County WSPG manual (wspg.pdf).
#
# wspgw.exe is a CONSOLE program with a numeric menu (1-7), not a true GUI.
# That means we can drive it by piping stdin instead of clicking — this script
# tries that first and falls back to manual GUI mode if stdin redirection
# doesn't work on your wspgw.exe build.
#
# Usage:
#   cd WSPGX
#   powershell -ExecutionPolicy Bypass -File .\goldens\generate-goldens.ps1
#
#   # Manual mode (if the auto-pipe doesn't work on your build):
#   powershell -ExecutionPolicy Bypass -File .\goldens\generate-goldens.ps1 -Manual
#
#   # Process just one study:
#   powershell -ExecutionPolicy Bypass -File .\goldens\generate-goldens.ps1 -Filter EX1.WSW

[CmdletBinding()]
param(
    [string]$CivildDir  = (Join-Path $PSScriptRoot '..\CIVILD'),
    [string]$GoldensDir = $PSScriptRoot,
    [string]$Filter     = '*.WSW',
    [switch]$Manual,
    [int]$TimeoutSec    = 30
)

$ErrorActionPreference = 'Stop'

$civild  = Resolve-Path $CivildDir
$goldens = Resolve-Path $GoldensDir
$exe     = Join-Path $civild 'wspgw.exe'
if (-not (Test-Path $exe)) {
    throw "wspgw.exe not found at $exe"
}

$wswFiles = Get-ChildItem -Path $civild -Filter $Filter -File | Sort-Object Name
Write-Host "Found $($wswFiles.Count) WSW file(s) in $civild"

# ─── Auto mode helper: drive wspgw.exe via stdin redirection ───────────────
function Invoke-WspgwAutomated {
    param(
        [string]$ExePath,
        [string]$WorkDir,
        [string]$WswName,
        [int]$TimeoutSeconds
    )

    # Menu sequence we feed wspgw.exe:
    #   2          — RUN Data File
    #   <name>     — the .WSW filename
    #   (defaults) — accept defaults to write .EDT then .OUT
    #   7          — exit
    # Different wspgw.exe builds have slightly different prompt counts; we
    # send a generous block of newlines (≈ Enter to accept defaults) and a 7
    # exit command at the end.
    $script = @(
        '2',
        $WswName,
        '', '', '', '', '', '', '', '', '',  # defaults / continues
        '7'
    ) -join "`r`n"

    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $ExePath
    $psi.WorkingDirectory = $WorkDir
    $psi.UseShellExecute = $false
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true

    $proc = [System.Diagnostics.Process]::Start($psi)
    $proc.StandardInput.Write($script + "`r`n")
    $proc.StandardInput.Close()

    if (-not $proc.WaitForExit($TimeoutSeconds * 1000)) {
        try { $proc.Kill() } catch {}
        return $false
    }
    return $proc.ExitCode -eq 0
}

# ─── Per-file work loop ────────────────────────────────────────────────────
foreach ($wsw in $wswFiles) {
    $name   = [System.IO.Path]::GetFileNameWithoutExtension($wsw.Name)
    $target = Join-Path $goldens $name

    if ((Test-Path (Join-Path $target "$name.OUT")) -and
        (Test-Path (Join-Path $target "$name.EDT"))) {
        Write-Host "[skip] $name — already in goldens/" -ForegroundColor DarkGray
        continue
    }

    Write-Host ""
    Write-Host "=== $name ===" -ForegroundColor Cyan

    # Pre-clean: any stale .OUT/.EDT for this study left in CIVILD\
    Get-ChildItem -Path $civild -Filter "$name.*" -File |
        Where-Object { $_.Extension -in '.OUT','.EDT' } |
        Remove-Item -Force -ErrorAction SilentlyContinue

    $outFile = Join-Path $civild "$name.OUT"
    $edtFile = Join-Path $civild "$name.EDT"

    if ($Manual) {
        Write-Host "Launching wspgw.exe… in the GUI:" -ForegroundColor Yellow
        Write-Host "  1) Choose '2 - RUN Data File'"
        Write-Host "  2) Select '$($wsw.Name)'"
        Write-Host "  3) Accept defaults to write both .EDT and .OUT"
        Write-Host "  4) Exit the program (option 7)"
        $proc = Start-Process -FilePath $exe -WorkingDirectory $civild -PassThru
        $proc.WaitForExit()
    } else {
        Write-Host "Auto mode: piping menu commands to wspgw.exe…"
        $ok = Invoke-WspgwAutomated -ExePath $exe -WorkDir $civild -WswName $wsw.Name `
                                    -TimeoutSeconds $TimeoutSec
        if (-not $ok) {
            Write-Warning "[$name] auto mode failed (exit code != 0 or timeout)."
            Write-Host "        Re-run with -Manual to drive the GUI by hand." -ForegroundColor DarkYellow
        }
    }

    if (-not (Test-Path $outFile)) {
        Write-Warning "[$name] $name.OUT was not produced — skipping move."
        continue
    }
    if (-not (Test-Path $edtFile)) {
        Write-Warning "[$name] $name.EDT was not produced — skipping move."
        continue
    }

    New-Item -ItemType Directory -Force -Path $target | Out-Null
    Copy-Item $wsw.FullName       (Join-Path $target $wsw.Name) -Force
    Move-Item $outFile            (Join-Path $target "$name.OUT") -Force
    Move-Item $edtFile            (Join-Path $target "$name.EDT") -Force

    Write-Host "[ok]   $name → goldens\$name\" -ForegroundColor Green
}

Write-Host ""
Write-Host "Done. goldens/ now contains:"
Get-ChildItem -Path $goldens -Directory | Sort-Object Name | ForEach-Object {
    $files = (Get-ChildItem $_.FullName -File | Measure-Object).Count
    Write-Host ("  {0,-8} {1} files" -f $_.Name, $files)
}

Write-Host ""
Write-Host "Next step: run the WSPGX test suite. The 'WSPGX engine matches" -ForegroundColor Cyan
Write-Host "WSPG golden outputs' suite activates automatically once .OUT files" -ForegroundColor Cyan
Write-Host "are present in goldens\<NAME>\." -ForegroundColor Cyan
