<#
.SYNOPSIS
    SoC Studio - Native Windows Dependency & Toolchain Verification Script (No WSL)
.DESCRIPTION
    Verifies Node.js 22+ (with node:sqlite), Python venv, LiteX, Migen, Apicula,
    Yosys, nextpnr-himbaechel/nextpnr-gowin, gowin_pack, openFPGALoader,
    RISC-V GCC, Git, GNU Make, and tar.
.PARAMETER Strict
    Exit with code 1 if any required dependency fails verification.
.PARAMETER OssCadSuitePath
    Optional explicit path to an existing oss-cad-suite directory.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\check_deps_windows.ps1 -Strict
#>
[CmdletBinding()]
param(
    [switch]$Strict,
    [string]$OssCadSuitePath = ''
)

$ErrorActionPreference = 'Continue'
$ToolchainRoot = Join-Path $env:USERPROFILE '.ecs-toolchain'
$EnvScript = Join-Path $ToolchainRoot 'env.ps1'

if (Test-Path -LiteralPath $EnvScript) {
    . $EnvScript
}

function Find-OssCadSuiteAuto {
    param([string]$HintPath)

    $candidates = New-Object System.Collections.Generic.List[string]
    if ($HintPath) { $candidates.Add($HintPath) }
    $envOssRoot = [Environment]::GetEnvironmentVariable('OSS_CAD_SUITE_ROOT')
    if ($envOssRoot) { $candidates.Add($envOssRoot) }
    $envOssBin = [Environment]::GetEnvironmentVariable('OSS_CAD_SUITE_BIN')
    if ($envOssBin) {
        $parent = Split-Path -Parent $envOssBin
        if ($parent) { $candidates.Add($parent) }
    }
    $candidates.Add((Join-Path $ToolchainRoot 'oss-cad-suite'))
    $candidates.Add((Join-Path $env:USERPROFILE 'oss-cad-suite'))
    $candidates.Add('C:\oss-cad-suite')
    $candidates.Add('C:\tools\oss-cad-suite')
    $candidates.Add('C:\FPGA\oss-cad-suite')
    $candidates.Add('D:\oss-cad-suite')
    $candidates.Add('D:\tools\oss-cad-suite')

    $yosysCmd = Get-Command 'yosys.exe' -ErrorAction SilentlyContinue
    if (-not $yosysCmd) { $yosysCmd = Get-Command 'yosys' -ErrorAction SilentlyContinue }
    if ($yosysCmd -and $yosysCmd.Source) {
        $binDir = Split-Path -Parent $yosysCmd.Source
        $rootDir = Split-Path -Parent $binDir
        if ($rootDir) { $candidates.Add($rootDir) }
    }

    foreach ($cand in $candidates) {
        if ([string]::IsNullOrWhiteSpace($cand)) { continue }
        $clean = $cand.Trim('"').TrimEnd('\', '/')
        if (Test-Path -LiteralPath (Join-Path $clean 'bin\yosys.exe')) {
            return $clean
        }
    }
    return $null
}

$DetectedOss = Find-OssCadSuiteAuto -HintPath $OssCadSuitePath
if ($DetectedOss) {
    $ossBin = Join-Path $DetectedOss 'bin'
    $ossLib = Join-Path $DetectedOss 'lib'
    $ossSoj = Join-Path $DetectedOss 'share\openFPGALoader'
    $env:YOSYSHQ_ROOT = $DetectedOss
    if (Test-Path -LiteralPath $ossSoj -PathType Container) {
        $env:OPENFPGALOADER_SOJ_DIR = $ossSoj
    }
    if ($env:PATH -notlike "*$ossBin*") {
        $env:PATH = "$env:PATH;$ossBin"
    }
    if ((Test-Path -LiteralPath $ossLib -PathType Container) -and ($env:PATH -notlike "*$ossLib*")) {
        $env:PATH = "$env:PATH;$ossLib"
    }
}

# Ensure isolated LiteX venv\Scripts takes precedence over OSS CAD Suite's bundled Python
$VenvScriptsDir = Join-Path $ToolchainRoot 'venv\Scripts'
if ((Test-Path -LiteralPath $VenvScriptsDir -PathType Container) -and ($env:PATH -notlike "$VenvScriptsDir*")) {
    $env:PATH = "$VenvScriptsDir;$env:PATH"
}
Remove-Item Env:\PYTHONHOME -ErrorAction SilentlyContinue
Remove-Item Env:\PYTHONPATH -ErrorAction SilentlyContinue

$script:PassCount = 0
$script:FailCount = 0
$script:WarnCount = 0

function Report-Pass {
    param([string]$Label, [string]$Version, [string]$Location)
    $script:PassCount++
    $v = if ($Version.Length -gt 32) { $Version.Substring(0, 32) } else { $Version }
    Write-Host ("[PASS] {0,-42} | {1,-32} | {2}" -f $Label, $v, $Location) -ForegroundColor Green
}

function Report-Fail {
    param([string]$Label, [string]$Reason, [string]$Hint = '')
    $script:FailCount++
    Write-Host ("[FAIL] {0,-42} | {1,-32} | {2}" -f $Label, 'MISSING / ERROR', $Reason) -ForegroundColor Red
    if ($Hint) {
        Write-Host ("       Hint: {0}" -f $Hint) -ForegroundColor DarkGray
    }
}

function Report-Warn {
    param([string]$Label, [string]$Message)
    $script:WarnCount++
    Write-Host ("[WARN] {0,-42} | {1}" -f $Label, $Message) -ForegroundColor Yellow
}

function Resolve-RealPython {
    $pyCandidates = New-Object System.Collections.Generic.List[string]
    $envLitexPy = [Environment]::GetEnvironmentVariable('LITEX_PYTHON')
    if ($envLitexPy) { $pyCandidates.Add($envLitexPy) }
    $pyCandidates.Add((Join-Path $ToolchainRoot 'venv\Scripts\python.exe'))
    $pyCandidates.Add((Join-Path $ToolchainRoot 'venv\bin\python.exe'))

    $cmdPy = Get-Command 'python.exe' -ErrorAction SilentlyContinue
    if ($cmdPy) { $pyCandidates.Add($cmdPy.Source) }
    $cmdPy3 = Get-Command 'python3.exe' -ErrorAction SilentlyContinue
    if ($cmdPy3) { $pyCandidates.Add($cmdPy3.Source) }

    foreach ($p in $pyCandidates) {
        if (-not $p -or -not (Test-Path -LiteralPath $p)) { continue }
        # Skip Microsoft Store zero-byte stub alias
        if ($p -like '*\Microsoft\WindowsApps\*') { continue }
        try {
            $out = & $p --version 2>&1
            $lines = @($out | ForEach-Object { "$_".Trim() } | Where-Object { $_ -ne '' })
            $first = if ($lines.Count -gt 0) { $lines[0] } else { '' }
            if ($LASTEXITCODE -eq 0 -and $first -match 'Python 3\.') {
                return $p
            }
        } catch {
            continue
        }
    }
    return $null
}

function Check-Binary {
    param(
        [string]$Label,
        [string[]]$FlagArgs,
        [string[]]$Names,
        [string]$Hint = ''
    )
    $lastError = ''
    foreach ($name in $Names) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source -and ($cmd.Source -notlike '*\Microsoft\WindowsApps\*')) {
            try {
                $psi = New-Object System.Diagnostics.ProcessStartInfo
                $psi.FileName = $cmd.Source
                $psi.Arguments = ($FlagArgs | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' '
                $psi.UseShellExecute = $false
                $psi.RedirectStandardOutput = $true
                $psi.RedirectStandardError = $true
                $psi.CreateNoWindow = $true
                if ($DetectedOss -and ($name -like 'yosys*' -or $name -like 'nextpnr*' -or $name -like 'openFPGALoader*')) {
                    $psi.WorkingDirectory = $DetectedOss
                    $psi.EnvironmentVariables['YOSYSHQ_ROOT'] = $DetectedOss
                    $ossLib = Join-Path $DetectedOss 'lib'
                    $ossBin = Join-Path $DetectedOss 'bin'
                    $psi.EnvironmentVariables['PATH'] = "$ossBin;$ossLib;$($psi.EnvironmentVariables['PATH'])"
                }
                $proc = [System.Diagnostics.Process]::Start($psi)
                $outTask = $proc.StandardOutput.ReadToEndAsync()
                $errTask = $proc.StandardError.ReadToEndAsync()
                $done = $proc.WaitForExit(15000)
                if (-not $done) {
                    try { $proc.Kill() } catch {}
                    $lastError = "$($cmd.Source) timed out"
                    $proc.Dispose()
                    continue
                }
                $proc.WaitForExit()
                $exitCode = [int]$proc.ExitCode
                $stdOut = $outTask.GetAwaiter().GetResult()
                $stdErr = $errTask.GetAwaiter().GetResult()
                $proc.Dispose()
                $lines = @(($stdOut + "`n" + $stdErr) -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
                $firstLine = if ($lines.Count -gt 0) { $lines[0] } else { '' }

                # If OSS CAD Suite yosys.exe needed environment.bat / environment.ps1, try isolated subshell
                if ((-not $firstLine -or $exitCode -ne 0) -and $DetectedOss -and ($name -like 'yosys*')) {
                    $ossEnvBat = Join-Path $DetectedOss 'environment.bat'
                    if (Test-Path -LiteralPath $ossEnvBat) {
                        $subPsi = New-Object System.Diagnostics.ProcessStartInfo
                        $subPsi.FileName = if ($env:ComSpec) { $env:ComSpec } else { 'cmd.exe' }
                        $subPsi.Arguments = "/d /s /c `"call `"$ossEnvBat`" >nul 2>&1 && $name $($FlagArgs -join ' ')`""
                        $subPsi.WorkingDirectory = $DetectedOss
                        $subPsi.UseShellExecute = $false
                        $subPsi.RedirectStandardOutput = $true
                        $subPsi.RedirectStandardError = $true
                        $subPsi.CreateNoWindow = $true
                        $sp = [System.Diagnostics.Process]::Start($subPsi)
                        $so = $sp.StandardOutput.ReadToEndAsync()
                        $se = $sp.StandardError.ReadToEndAsync()
                        if ($sp.WaitForExit(15000)) {
                            $sp.WaitForExit()
                            $sOut = $so.GetAwaiter().GetResult()
                            $sErr = $se.GetAwaiter().GetResult()
                            $sCode = [int]$sp.ExitCode
                            $sp.Dispose()
                            $sLines = @(($sOut + "`n" + $sErr) -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
                            if ($sLines.Count -gt 0 -and $sCode -eq 0) {
                                Report-Pass "$Label ($name)" $sLines[0] "$($cmd.Source) [via environment.bat]"
                                return $true
                            }
                        } else {
                            try { $sp.Kill() } catch {}
                            $sp.Dispose()
                        }
                    }
                    $ossEnvPs1 = Join-Path $DetectedOss 'environment.ps1'
                    if (Test-Path -LiteralPath $ossEnvPs1) {
                        $escapedEnvPs1 = $ossEnvPs1 -replace "'", "''"
                        $global:LASTEXITCODE = 0
                        $subOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "& { . '$escapedEnvPs1'; $name $($FlagArgs -join ' ') }" 2>&1
                        $subLines = @($subOut | ForEach-Object { "$_".Trim() } | Where-Object { $_ -ne '' })
                        if ($subLines.Count -gt 0 -and $global:LASTEXITCODE -eq 0) {
                            Report-Pass "$Label ($name)" $subLines[0] "$($cmd.Source) [via environment.ps1]"
                            return $true
                        }
                    }
                }

                if ($exitCode -lt 0 -or ((-not $firstLine) -and $exitCode -ne 0)) {
                    $lastError = "$($cmd.Source) exited with code $exitCode"
                    continue
                }
                if (-not $firstLine) { $firstLine = 'installed' }
                Report-Pass "$Label ($name)" $firstLine $cmd.Source
                return $true
            } catch {
                $lastError = "$($cmd.Source): $($_.Exception.Message)"
            }
        }
    }
    $reason = if ($lastError) { $lastError } else { "Tried: " + ($Names -join ', ') }
    Report-Fail $Label $reason $Hint
    return $false
}

Write-Host "=============================================================================================" -ForegroundColor Cyan
Write-Host "  SoC Studio - Native Windows Toolchain & Runtime Verification (No WSL)" -ForegroundColor Cyan
Write-Host "=============================================================================================" -ForegroundColor Cyan
if ($DetectedOss) {
    Write-Host "  Detected OSS CAD Suite: $DetectedOss" -ForegroundColor DarkCyan
} else {
    Write-Host "  Detected OSS CAD Suite: <not found>" -ForegroundColor Yellow
}
Write-Host "---------------------------------------------------------------------------------------------" -ForegroundColor DarkGray

# 1. Node.js 22+ & node:sqlite
$nodeCmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue
if (-not $nodeCmd) { $nodeCmd = Get-Command 'node' -ErrorAction SilentlyContinue }
if ($nodeCmd) {
    $nodeVer = (& $nodeCmd.Source -v 2>&1 | Select-Object -First 1 | Out-String).Trim()
    $major = 0
    if ($nodeVer -match '^v(\d+)') { $major = [int]$Matches[1] }
    $sqliteOk = $false
    try {
        & $nodeCmd.Source -e "import('node:sqlite').then(()=>process.exit(0)).catch(()=>process.exit(1))" 2>$null
        if ($LASTEXITCODE -eq 0) { $sqliteOk = $true }
    } catch {}
    if ($major -ge 22 -and $sqliteOk) {
        Report-Pass 'Node.js >= 22 & node:sqlite' $nodeVer $nodeCmd.Source
    } else {
        Report-Fail 'Node.js >= 22 & node:sqlite' "Found $nodeVer (Node 22+ required)" 'Install with: winget install OpenJS.NodeJS.LTS'
    }
} else {
    Report-Fail 'Node.js 22+' 'node.exe not found in PATH' 'Install with: winget install OpenJS.NodeJS.LTS'
}

Check-Binary -Label 'npm CLI' -FlagArgs @('-v') -Names @('npm.cmd', 'npm') | Out-Null

# 2. Python 3 & LiteX Stack
$pythonExe = Resolve-RealPython
if ($pythonExe) {
    $pyVer = (& $pythonExe --version 2>&1 | Select-Object -First 1 | Out-String).Trim()
    Report-Pass 'Python 3 Runtime' $pyVer $pythonExe

    $litexCheck = & $pythonExe -c 'import migen, litex, litex_boards.platforms.sipeed_tang_nano_9k as p; dev = p.Platform(toolchain="apicula").device; print(dev)' 2>&1
    if ($LASTEXITCODE -eq 0) {
        Report-Pass 'LiteX + Migen + Tang Nano 9K' (($litexCheck | Select-Object -Last 1 | Out-String).Trim()) $pythonExe
    } else {
        Report-Fail 'LiteX + LiteX-Boards' (($litexCheck | Select-Object -Last 2 | Out-String).Trim() -replace '\r?\n', ' ') 'Re-run scripts\install_windows.ps1'
    }

    $apyCheck = & $pythonExe -c 'import apycula; print("apycula ok")' 2>&1
    if ($LASTEXITCODE -eq 0) {
        Report-Pass 'Apicula Python Library' 'installed' $pythonExe
    } else {
        Report-Fail 'Apicula Python Library' 'apycula import failed' 'Run: venv\Scripts\pip.exe install apycula'
    }

    $cpuCheck = & $pythonExe -c 'import pythondata_cpu_picorv32, pythondata_cpu_vexriscv; print("picorv32+vexriscv ok")' 2>&1
    if ($LASTEXITCODE -eq 0) {
        Report-Pass 'CPU Cores (PicoRV32 + VexRiscv)' 'installed' $pythonExe
    } else {
        Report-Warn 'CPU Cores' 'One or both pythondata CPU packages missing'
    }

    $mesonOk = & $pythonExe -c 'import mesonbuild, sys; print("meson ok")' 2>&1
    if ($LASTEXITCODE -eq 0) {
        Report-Pass 'Meson Build System' 'installed' $pythonExe
    } else {
        Report-Fail 'Meson Build System' 'meson not found in venv' 'Run: venv\Scripts\pip.exe install meson ninja'
    }
} else {
    Report-Fail 'Python 3 Runtime' 'No real Python 3.10+ found (Store stub skipped)' 'Install with: winget install Python.Python.3.12'
}

Check-Binary -Label 'Ninja Build Tool' -FlagArgs @('--version') -Names @('ninja.exe', 'ninja') -Hint 'Installed into venv\Scripts via pip' | Out-Null

# 3. OSS CAD Suite / Gowin FPGA Tools
Check-Binary -Label 'Yosys RTL Synthesis' -FlagArgs @('-V') -Names @('yosys.exe', 'yosys') -Hint 'Provide -OssCadSuitePath or re-run install_windows.ps1' | Out-Null
Check-Binary -Label 'nextpnr Gowin PnR' -FlagArgs @('--version') -Names @('nextpnr-himbaechel.exe', 'nextpnr-gowin.exe', 'nextpnr-himbaechel', 'nextpnr-gowin') -Hint 'Included in OSS CAD Suite bin\' | Out-Null
Check-Binary -Label 'gowin_pack (Apicula)' -FlagArgs @('--help') -Names @('gowin_pack.exe', 'gowin_pack') -Hint 'Included in OSS CAD Suite bin\ or venv\Scripts' | Out-Null
Check-Binary -Label 'openFPGALoader JTAG' -FlagArgs @('--Version') -Names @('openFPGALoader.exe', 'openFPGALoader') -Hint 'Included in OSS CAD Suite bin\' | Out-Null

# 4. RISC-V Bare-Metal GCC
Check-Binary -Label 'RISC-V Bare-Metal GCC' -FlagArgs @('--version') -Names @('riscv-none-elf-gcc.exe', 'riscv64-unknown-elf-gcc.exe', 'riscv32-unknown-elf-gcc.exe') -Hint 'Re-run scripts\install_windows.ps1 to fetch xPack RISC-V GCC' | Out-Null

# 5. Build Essentials
Check-Binary -Label 'Git' -FlagArgs @('--version') -Names @('git.exe', 'git') -Hint 'Install with: winget install Git.Git' | Out-Null
Check-Binary -Label 'GNU Make' -FlagArgs @('--version') -Names @('make.exe', 'mingw32-make.exe', 'make') -Hint 'Install with: winget install ezwinports.make' | Out-Null
Check-Binary -Label 'tar Archive Tool' -FlagArgs @('--version') -Names @('tar.exe', 'tar') -Hint 'Built into Windows 10/11 System32' | Out-Null

Write-Host "---------------------------------------------------------------------------------------------" -ForegroundColor DarkGray
Write-Host ("Verification Summary: PASSED={0}, FAILED={1}, WARNINGS={2}" -f $script:PassCount, $script:FailCount, $script:WarnCount) -ForegroundColor Cyan
Write-Host "---------------------------------------------------------------------------------------------" -ForegroundColor DarkGray

if ($Strict -and $script:FailCount -gt 0) {
    Write-Host "[ERROR] Strict verification failed ($($script:FailCount) missing or broken dependencies)." -ForegroundColor Red
    exit 1
}

if ($script:FailCount -eq 0) {
    Write-Host "[OK] Native Windows toolchain is ready for SoC Studio!" -ForegroundColor Green
}
exit 0
