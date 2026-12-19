<#
.SYNOPSIS
    SoC Studio - Native Windows Full-Stack Installer (No WSL)
.DESCRIPTION
    Installs and verifies the complete LiteX + Tang Nano 9K toolchain natively on Windows:
      1. Pre-flight system, disk, architecture, and network checks
      2. Auto-detect existing OSS CAD Suite (or enter custom path, or download fresh)
      3. Verify/install Node.js 22+, Git, and GNU Make (via winget if available)
      4. Create isolated Python venv (%USERPROFILE%\.ecs-toolchain\venv) & install LiteX stack
      5. Detect or install xPack GNU RISC-V Embedded GCC (win32-x64.zip)
      6. Generate env.ps1 / env.cmd, optionally persist User env vars, & run strict check
.PARAMETER OssCadSuitePath
    Explicit path to an existing oss-cad-suite directory (skips download).
.PARAMETER InstallNewOssCadSuite
    Force downloading and installing a fresh OSS CAD Suite into %USERPROFILE%\.ecs-toolchain\oss-cad-suite.
.PARAMETER NonInteractive
    Do not prompt for input; auto-uses detected OSS CAD Suite or installs if missing.
.PARAMETER SkipNpmInstall
    Skip running `npm install` in the repository root.
.PARAMETER SkipUserEnvPersist
    Do not modify Windows User-level environment variables.
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\install_windows.ps1
.EXAMPLE
    powershell -ExecutionPolicy Bypass -File .\scripts\install_windows.ps1 -OssCadSuitePath "C:\oss-cad-suite"
#>
[CmdletBinding()]
param(
    [string]$OssCadSuitePath = '',
    [switch]$InstallNewOssCadSuite,
    [switch]$NonInteractive,
    [switch]$SkipNpmInstall,
    [switch]$SkipUserEnvPersist
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Ensure TLS 1.2 for GitHub HTTPS downloads on PowerShell 5.1
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls13
} catch {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir
$ToolchainRoot = Join-Path $env:USERPROFILE '.ecs-toolchain'
$VenvDir = Join-Path $ToolchainRoot 'venv'
$DefaultOssDir = Join-Path $ToolchainRoot 'oss-cad-suite'
$RiscvDir = Join-Path $ToolchainRoot 'riscv-gcc'
$TempDir = Join-Path $env:TEMP 'ecs-soc-studio-install'
$LogFile = Join-Path $ToolchainRoot 'install_windows.log'

New-Item -ItemType Directory -Force -Path $ToolchainRoot | Out-Null
New-Item -ItemType Directory -Force -Path $TempDir | Out-Null

function Write-Log {
    param(
        [ValidateSet('INFO', 'OK', 'WARN', 'ERROR', 'STEP')]
        [string]$Level,
        [string]$Message
    )
    $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $line = "[$ts] [$Level] $Message"
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
    switch ($Level) {
        'STEP'  { Write-Host "`n$Message" -ForegroundColor Cyan }
        'OK'    { Write-Host "[OK]    $Message" -ForegroundColor Green }
        'WARN'  { Write-Host "[WARN]  $Message" -ForegroundColor Yellow }
        'ERROR' { Write-Host "[ERROR] $Message" -ForegroundColor Red }
        default { Write-Host "[INFO]  $Message" -ForegroundColor Gray }
    }
}

function Invoke-WithRetry {
    param(
        [string]$Label,
        [int]$MaxAttempts = 3,
        [int]$DelaySeconds = 3,
        [scriptblock]$Action
    )
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            return (& $Action)
        } catch {
            if ($attempt -eq $MaxAttempts) {
                throw "Failed '$Label' after $MaxAttempts attempts: $($_.Exception.Message)"
            }
            Write-Log WARN "$Label failed (attempt $attempt/$MaxAttempts): $($_.Exception.Message). Retrying in ${DelaySeconds}s..."
            Start-Sleep -Seconds $DelaySeconds
        }
    }
}

function Download-FileRobust {
    param(
        [string]$Url,
        [string]$Destination,
        [string]$Label
    )
    Write-Log INFO "Downloading $Label from $Url"
    if (Test-Path -LiteralPath $Destination) {
        Remove-Item -LiteralPath $Destination -Force -ErrorAction SilentlyContinue
    }

    $curlExe = Get-Command 'curl.exe' -ErrorAction SilentlyContinue
    if ($curlExe) {
        Invoke-WithRetry -Label $Label -MaxAttempts 3 -DelaySeconds 4 -Action {
            & $curlExe.Source -fL --retry 3 --retry-delay 2 --progress-bar -o $Destination $Url
            if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Destination)) {
                throw "curl.exe exited with code $LASTEXITCODE"
            }
        }
    } else {
        Invoke-WithRetry -Label $Label -MaxAttempts 3 -DelaySeconds 4 -Action {
            $oldProg = $ProgressPreference
            try {
                $ProgressPreference = 'SilentlyContinue'
                Invoke-WebRequest -Uri $Url -OutFile $Destination -UseBasicParsing
            } finally {
                $ProgressPreference = $oldProg
            }
            if (-not (Test-Path -LiteralPath $Destination)) {
                throw "Output file missing after Invoke-WebRequest"
            }
        }
    }

    $sizeBytes = (Get-Item -LiteralPath $Destination).Length
    if ($sizeBytes -lt 102400) {
        throw "Downloaded file '$Destination' is unexpectedly small ($sizeBytes bytes). It may be an HTML error page."
    }
    $sizeMb = [math]::Round($sizeBytes / 1MB, 1)
    Write-Log OK "Downloaded $Label ($sizeMb MB) -> $Destination"
}

function Get-EnvValue {
    param([string]$Name)
    return [Environment]::GetEnvironmentVariable($Name)
}

function Format-ProcessArgs {
    param([string[]]$ArgsList)
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($arg in $ArgsList) {
        if ($null -eq $arg) { continue }
        $s = [string]$arg
        if ($s -eq '') {
            $parts.Add('""')
        } elseif ($s -match '[\s"]') {
            $escaped = $s -replace '(\\*)"', '$1$1\"'
            $escaped = $escaped -replace '(\\+)$', '$1$1'
            $parts.Add('"' + $escaped + '"')
        } else {
            $parts.Add($s)
        }
    }
    return ($parts -join ' ')
}

function Invoke-NativeProbe {
    param(
        [string]$FilePath,
        [string]$ArgumentString = '',
        [string[]]$Arguments = @(),
        [string[]]$PrependPaths = @(),
        [hashtable]$ExtraEnv = @{},
        [string]$WorkingDirectory = '',
        [int]$TimeoutMs = 15000
    )
    $proc = $null
    try {
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $FilePath
        if ($ArgumentString) {
            $psi.Arguments = $ArgumentString
        } elseif ($Arguments.Count -gt 0) {
            $psi.Arguments = Format-ProcessArgs -ArgsList $Arguments
        }
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.CreateNoWindow = $true
        if ($WorkingDirectory -and (Test-Path -LiteralPath $WorkingDirectory -PathType Container)) {
            $psi.WorkingDirectory = $WorkingDirectory
        }

        if ($PrependPaths.Count -gt 0) {
            $valid = @($PrependPaths | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Container) })
            if ($valid.Count -gt 0) {
                $existingPath = $psi.EnvironmentVariables['PATH']
                $psi.EnvironmentVariables['PATH'] = (($valid -join ';') + ';' + $existingPath)
            }
        }
        foreach ($k in $ExtraEnv.Keys) {
            $val = $ExtraEnv[$k]
            if ($null -eq $val) {
                if ($psi.EnvironmentVariables.ContainsKey($k)) {
                    $psi.EnvironmentVariables.Remove($k)
                }
            } else {
                $psi.EnvironmentVariables[$k] = [string]$val
            }
        }

        $proc = [System.Diagnostics.Process]::Start($psi)
        if ($null -eq $proc) {
            return [PSCustomObject]@{ ExitCode = -1; FirstLine = ''; StdOut = ''; StdErr = ''; Error = 'Process.Start returned null' }
        }
        $outTask = $proc.StandardOutput.ReadToEndAsync()
        $errTask = $proc.StandardError.ReadToEndAsync()
        $finished = $proc.WaitForExit($TimeoutMs)
        if (-not $finished) {
            try { $proc.Kill() } catch {}
            return [PSCustomObject]@{ ExitCode = -2; FirstLine = ''; StdOut = ''; StdErr = ''; Error = "Timed out after ${TimeoutMs}ms" }
        }
        $proc.WaitForExit()
        $stdOut = $outTask.GetAwaiter().GetResult()
        $stdErr = $errTask.GetAwaiter().GetResult()
        $combined = ($stdOut + "`n" + $stdErr) -split '\r?\n'
        $nonEmpty = @($combined | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' })
        $first = if ($nonEmpty.Count -gt 0) { $nonEmpty[0] } else { '' }
        $exitCode = [int]$proc.ExitCode
        $global:LASTEXITCODE = $exitCode
        return [PSCustomObject]@{
            ExitCode  = $exitCode
            FirstLine = $first
            StdOut    = $stdOut.Trim()
            StdErr    = $stdErr.Trim()
            Error     = ''
        }
    } catch {
        $global:LASTEXITCODE = -1
        return [PSCustomObject]@{
            ExitCode  = -1
            FirstLine = ''
            StdOut    = ''
            StdErr    = ''
            Error     = $_.Exception.Message
        }
    } finally {
        if ($null -ne $proc) { $proc.Dispose() }
    }
}

function Invoke-NativeFirstLine {
    param(
        [string]$FilePath,
        [string[]]$Arguments,
        [string[]]$PrependPaths = @(),
        [hashtable]$ExtraEnv = @{},
        [string]$WorkingDirectory = ''
    )
    $res = Invoke-NativeProbe -FilePath $FilePath -Arguments $Arguments -PrependPaths $PrependPaths -ExtraEnv $ExtraEnv -WorkingDirectory $WorkingDirectory
    return $res.FirstLine
}

function Test-OssCadSuiteDir {
    param([string]$DirPath)
    if ([string]::IsNullOrWhiteSpace($DirPath)) { return $null }
    $clean = $DirPath.Trim('"').TrimEnd('\', '/')
    if (-not (Test-Path -LiteralPath $clean -PathType Container)) { return $null }

    # Handle user accidentally selecting the bin\ folder itself
    if ((Split-Path -Leaf $clean) -ieq 'bin') {
        $parent = Split-Path -Parent $clean
        if ($parent -and (Test-Path -LiteralPath (Join-Path $parent 'bin\yosys.exe'))) {
            $clean = $parent
        }
    }

    $binDir = Join-Path $clean 'bin'
    $libDir = Join-Path $clean 'lib'
    $py3BinDir = Join-Path $clean 'py3bin'
    $envBat = Join-Path $clean 'environment.bat'
    $envPs1 = Join-Path $clean 'environment.ps1'
    $sojDir = Join-Path $clean 'share\openFPGALoader'
    $yosys = Join-Path $binDir 'yosys.exe'
    $nextpnrH = Join-Path $binDir 'nextpnr-himbaechel.exe'
    $nextpnrG = Join-Path $binDir 'nextpnr-gowin.exe'
    $gowinPack = Join-Path $binDir 'gowin_pack.exe'
    $loader = Join-Path $binDir 'openFPGALoader.exe'

    if (-not (Test-Path -LiteralPath $yosys)) { return $null }
    $hasNextpnr = (Test-Path -LiteralPath $nextpnrH) -or (Test-Path -LiteralPath $nextpnrG)
    if (-not $hasNextpnr) { return $null }

    # Probe 1: Direct yosys.exe -V with bin/lib/py3bin on PATH and YOSYSHQ_ROOT set
    $probePaths = @($binDir)
    if (Test-Path -LiteralPath $libDir -PathType Container) { $probePaths += $libDir }
    if (Test-Path -LiteralPath $py3BinDir -PathType Container) { $probePaths += $py3BinDir }
    $probeEnv = @{ YOSYSHQ_ROOT = $clean }
    if (Test-Path -LiteralPath $sojDir -PathType Container) {
        $probeEnv['OPENFPGALOADER_SOJ_DIR'] = $sojDir
    }
    $probeErrors = New-Object System.Collections.Generic.List[string]
    $yosysVer = ''
    $probeMethod = 'direct'

    $p1 = Invoke-NativeProbe -FilePath $yosys -Arguments @('-V') -PrependPaths $probePaths -ExtraEnv $probeEnv -WorkingDirectory $clean
    if ($p1.FirstLine -and $p1.ExitCode -eq 0) {
        $yosysVer = $p1.FirstLine
    } else {
        $detail1 = if ($p1.Error) { $p1.Error } elseif ($p1.StdErr) { $p1.StdErr } else { "exit $($p1.ExitCode)" }
        $probeErrors.Add("direct: $detail1")
    }

    # Probe 2: cmd.exe loading environment.bat (matches YosysHQ official Windows wrapper)
    if ((-not $yosysVer) -and (Test-Path -LiteralPath $envBat)) {
        $cmdExe = if ($env:ComSpec) { $env:ComSpec } else { 'cmd.exe' }
        $p2 = Invoke-NativeProbe -FilePath $cmdExe -ArgumentString "/d /s /c `"call `"$envBat`" >nul 2>&1 && yosys -V`"" -WorkingDirectory $clean
        if ($p2.FirstLine -and $p2.ExitCode -eq 0) {
            $yosysVer = $p2.FirstLine
            $probeMethod = 'environment.bat'
        } else {
            $detail2 = if ($p2.Error) { $p2.Error } elseif ($p2.StdErr) { $p2.StdErr } else { "exit $($p2.ExitCode)" }
            $probeErrors.Add("bat: $detail2")
        }
    }

    # Probe 3: isolated child PowerShell loading environment.ps1
    if ((-not $yosysVer) -and (Test-Path -LiteralPath $envPs1)) {
        $escapedEnvPs1 = $envPs1 -replace "'", "''"
        $psExe = Get-Command 'powershell.exe' -ErrorAction SilentlyContinue
        if ($psExe -and $psExe.Source) {
            $p3 = Invoke-NativeProbe -FilePath $psExe.Source -Arguments @(
                '-NoProfile',
                '-ExecutionPolicy', 'Bypass',
                '-Command', "& { . '$escapedEnvPs1'; yosys -V }"
            ) -WorkingDirectory $clean
            if ($p3.FirstLine -and $p3.ExitCode -eq 0) {
                $yosysVer = $p3.FirstLine
                $probeMethod = 'environment.ps1'
            } else {
                $detail3 = if ($p3.Error) { $p3.Error } elseif ($p3.StdErr) { $p3.StdErr } else { "exit $($p3.ExitCode)" }
                $probeErrors.Add("ps1: $detail3")
            }
        }
    }

    $yosysDiag = ''
    if (-not $yosysVer) {
        $yosysDiag = ($probeErrors -join ' | ')
        $yosysVer = 'unknown'
    }

    return [PSCustomObject]@{
        Root               = $clean
        Bin                = $binDir
        Lib                = $libDir
        EnvBat             = $envBat
        HasEnvBat          = (Test-Path -LiteralPath $envBat)
        EnvPs1             = $envPs1
        HasEnvPs1          = (Test-Path -LiteralPath $envPs1)
        SojDir             = $sojDir
        HasSojDir          = (Test-Path -LiteralPath $sojDir -PathType Container)
        HasGowinPack       = (Test-Path -LiteralPath $gowinPack)
        HasLoader          = (Test-Path -LiteralPath $loader)
        YosysVersion       = $yosysVer
        YosysProbeMethod   = $probeMethod
        YosysDiag          = $yosysDiag
        UsedEnvPs1Fallback = ($probeMethod -ne 'direct')
        NextpnrTool        = if (Test-Path -LiteralPath $nextpnrH) { 'nextpnr-himbaechel.exe' } else { 'nextpnr-gowin.exe' }
    }
}

function Find-ExistingOssCadSuites {
    $rawCandidates = New-Object System.Collections.Generic.List[string]
    if ($OssCadSuitePath) { $rawCandidates.Add($OssCadSuitePath) }
    $envOssRoot = Get-EnvValue 'OSS_CAD_SUITE_ROOT'
    if ($envOssRoot) { $rawCandidates.Add($envOssRoot) }
    $envOssBin = Get-EnvValue 'OSS_CAD_SUITE_BIN'
    if ($envOssBin) {
        $parent = Split-Path -Parent $envOssBin
        if ($parent) { $rawCandidates.Add($parent) }
    }

    $rawCandidates.Add($DefaultOssDir)
    $rawCandidates.Add((Join-Path $env:USERPROFILE 'oss-cad-suite'))
    $rawCandidates.Add((Join-Path $env:USERPROFILE 'Downloads\oss-cad-suite'))
    $rawCandidates.Add((Join-Path $env:USERPROFILE 'Desktop\oss-cad-suite'))
    $rawCandidates.Add('C:\oss-cad-suite')
    $rawCandidates.Add('C:\tools\oss-cad-suite')
    $rawCandidates.Add('C:\FPGA\oss-cad-suite')
    $rawCandidates.Add('C:\Program Files\oss-cad-suite')
    $rawCandidates.Add('D:\oss-cad-suite')
    $rawCandidates.Add('D:\tools\oss-cad-suite')
    $rawCandidates.Add('D:\FPGA\oss-cad-suite')
    $rawCandidates.Add('E:\oss-cad-suite')

    $yosysInPath = Get-Command 'yosys.exe' -ErrorAction SilentlyContinue
    if ($yosysInPath -and $yosysInPath.Source) {
        $binDir = Split-Path -Parent $yosysInPath.Source
        $rawCandidates.Add((Split-Path -Parent $binDir))
    }

    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    $found = New-Object System.Collections.Generic.List[object]

    foreach ($cand in $rawCandidates) {
        if ([string]::IsNullOrWhiteSpace($cand)) { continue }
        $info = Test-OssCadSuiteDir -DirPath $cand
        if ($null -ne $info -and $seen.Add($info.Root)) {
            $found.Add($info)
        }
    }
    return $found
}

function Find-RealPython {
    $candidates = New-Object System.Collections.Generic.List[string]
    $pyLauncher = Get-Command 'py.exe' -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        try {
            $detected = & $pyLauncher.Source -3 -c 'import sys; print(sys.executable)' 2>$null
            if ($LASTEXITCODE -eq 0 -and $detected) {
                $candidates.Add(($detected | Select-Object -Last 1).ToString().Trim())
            }
        } catch {}
    }

    $wherePy = @(Get-Command 'python.exe' -All -ErrorAction SilentlyContinue)
    foreach ($item in $wherePy) {
        if ($item -and $item.Source) { $candidates.Add($item.Source) }
    }

    $localAppData = Get-EnvValue 'LOCALAPPDATA'
    foreach ($ver in @('313', '312', '311', '310')) {
        if ($localAppData) {
            $candidates.Add((Join-Path $localAppData "Programs\Python\Python$ver\python.exe"))
        }
        $candidates.Add("C:\Python$ver\python.exe")
    }

    foreach ($cand in $candidates) {
        if (-not $cand -or -not (Test-Path -LiteralPath $cand)) { continue }
        if ($cand -like '*\Microsoft\WindowsApps\*') { continue }
        $verLine = Invoke-NativeFirstLine -FilePath $cand -Arguments @('--version')
        if ($LASTEXITCODE -eq 0 -and $verLine -match 'Python 3\.(1[0-9]|[2-9][0-9])') {
            return [PSCustomObject]@{ Path = $cand; Version = $verLine }
        }
    }
    return $null
}

function Find-GnuMakeDir {
    $makeCmd = Get-Command 'make.exe' -ErrorAction SilentlyContinue
    if ($makeCmd -and $makeCmd.Source) {
        return Split-Path -Parent $makeCmd.Source
    }
    $localAppData = Get-EnvValue 'LOCALAPPDATA'
    $candidates = @(
        'C:\Program Files (x86)\GnuWin32\bin',
        'C:\Program Files\Git\usr\bin',
        'C:\msys64\usr\bin',
        'C:\ProgramData\chocolatey\bin'
    )
    if ($localAppData) {
        $candidates += (Join-Path $localAppData 'Microsoft\WinGet\Links')
    }
    foreach ($dir in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $dir 'make.exe')) {
            return $dir
        }
    }
    return $null
}

function Install-ViaWinget {
    param([string]$PackageId, [string]$Label)
    $winget = Get-Command 'winget.exe' -ErrorAction SilentlyContinue
    if (-not $winget) {
        Write-Log WARN "winget not available. Please install '$Label' ($PackageId) manually."
        return $false
    }
    Write-Log INFO "Installing $Label via winget ($PackageId)..."
    & $winget.Source install --id $PackageId -e --silent --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -eq 0) {
        # Refresh session PATH from Machine + User registry
        $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $env:PATH = "$machinePath;$userPath"
        Write-Log OK "Installed $Label successfully via winget."
        return $true
    }
    Write-Log WARN "winget install for $Label exited with code $LASTEXITCODE."
    return $false
}

function Install-OssCadSuiteFresh {
    Write-Log INFO "Querying latest YosysHQ OSS CAD Suite release for windows-x64..."
    $apiUrl = 'https://api.github.com/repos/YosysHQ/oss-cad-suite-build/releases/latest'
    $release = Invoke-WithRetry -Label 'GitHub API (oss-cad-suite-build)' -Action {
        Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'SoC-Studio-Windows-Installer' }
    }

    $releaseAssets = @()
    if ($release -and $release.PSObject.Properties['assets'] -and $release.assets) {
        $releaseAssets = @($release.assets)
    }
    $asset = $releaseAssets | Where-Object {
        $_.name -match 'windows-x64' -and ($_.name -match '\.tgz$' -or $_.name -match '\.exe$')
    } | Select-Object -First 1

    if (-not $asset) {
        throw "Could not find a windows-x64 asset (.tgz or .exe) in latest oss-cad-suite-build release."
    }

    $archivePath = Join-Path $TempDir $asset.name
    Download-FileRobust -Url $asset.browser_download_url -Destination $archivePath -Label $asset.name

    if (Test-Path -LiteralPath $DefaultOssDir) {
        Write-Log INFO "Removing previous incomplete folder: $DefaultOssDir"
        Remove-Item -LiteralPath $DefaultOssDir -Recurse -Force
    }

    if ($asset.name -match '\.tgz$') {
        $tarExe = Get-Command 'tar.exe' -ErrorAction Stop
        Write-Log INFO "Extracting $($asset.name) to $ToolchainRoot (this may take 1-2 minutes)..."
        & $tarExe.Source -xzf $archivePath -C $ToolchainRoot
        if ($LASTEXITCODE -ne 0) {
            throw "tar.exe extraction failed with exit code $LASTEXITCODE"
        }
    } else {
        Write-Log INFO "Extracting self-extracting archive $($asset.name) to $ToolchainRoot..."
        $proc = Start-Process -FilePath $archivePath -ArgumentList @('-y', "-o$ToolchainRoot") -Wait -PassThru -NoNewWindow
        if ($proc.ExitCode -ne 0) {
            throw "OSS CAD Suite extractor exited with code $($proc.ExitCode)"
        }
    }

    Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue
    $verified = Test-OssCadSuiteDir -DirPath $DefaultOssDir
    if (-not $verified) {
        throw "OSS CAD Suite extraction completed, but required binaries were not found under $DefaultOssDir\bin."
    }
    return $verified
}

function Ensure-RiscvGcc {
    # Check existing installations first
    foreach ($name in @('riscv-none-elf-gcc.exe', 'riscv64-unknown-elf-gcc.exe', 'riscv32-unknown-elf-gcc.exe')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue
        if ($cmd -and $cmd.Source) {
            $ver = Invoke-NativeFirstLine -FilePath $cmd.Source -Arguments @('--version')
            Write-Log OK "Using existing RISC-V GCC: $ver ($($cmd.Source))"
            return (Split-Path -Parent $cmd.Source)
        }
    }
    $localBin = Join-Path $RiscvDir 'bin'
    if (Test-Path -LiteralPath (Join-Path $localBin 'riscv-none-elf-gcc.exe')) {
        $ver = Invoke-NativeFirstLine -FilePath (Join-Path $localBin 'riscv-none-elf-gcc.exe') -Arguments @('--version')
        Write-Log OK "Using existing local RISC-V GCC: $ver ($localBin)"
        return $localBin
    }

    Write-Log INFO "Querying latest xPack GNU RISC-V Embedded GCC release (win32-x64.zip)..."
    $apiUrl = 'https://api.github.com/repos/xpack-dev-tools/riscv-none-elf-gcc-xpack/releases/latest'
    $release = Invoke-WithRetry -Label 'GitHub API (riscv-none-elf-gcc-xpack)' -Action {
        Invoke-RestMethod -Uri $apiUrl -Headers @{ 'User-Agent' = 'SoC-Studio-Windows-Installer' }
    }
    $releaseAssets = @()
    if ($release -and $release.PSObject.Properties['assets'] -and $release.assets) {
        $releaseAssets = @($release.assets)
    }
    $asset = $releaseAssets | Where-Object { $_.name -match 'win32-x64\.zip$' } | Select-Object -First 1
    if (-not $asset) {
        throw "Could not find a win32-x64.zip asset in latest riscv-none-elf-gcc-xpack release."
    }

    $zipPath = Join-Path $TempDir $asset.name
    Download-FileRobust -Url $asset.browser_download_url -Destination $zipPath -Label $asset.name

    $extractTemp = Join-Path $TempDir 'riscv-extract'
    if (Test-Path -LiteralPath $extractTemp) { Remove-Item -LiteralPath $extractTemp -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $extractTemp | Out-Null

    Write-Log INFO "Extracting $($asset.name)..."
    $tarExe = Get-Command 'tar.exe' -ErrorAction SilentlyContinue
    if ($tarExe) {
        & $tarExe.Source -xf $zipPath -C $extractTemp
        if ($LASTEXITCODE -ne 0) {
            throw "tar.exe failed extracting RISC-V GCC (code $LASTEXITCODE)"
        }
    } else {
        Expand-Archive -LiteralPath $zipPath -DestinationPath $extractTemp -Force
    }

    if (Test-Path -LiteralPath $RiscvDir) { Remove-Item -LiteralPath $RiscvDir -Recurse -Force }
    $innerDirs = @(Get-ChildItem -LiteralPath $extractTemp -Directory)
    if ($innerDirs.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $innerDirs[0].FullName 'bin\riscv-none-elf-gcc.exe'))) {
        Move-Item -LiteralPath $innerDirs[0].FullName -Destination $RiscvDir
    } else {
        Move-Item -LiteralPath $extractTemp -Destination $RiscvDir
    }

    Remove-Item -LiteralPath $zipPath -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $extractTemp -Recurse -Force -ErrorAction SilentlyContinue

    if (-not (Test-Path -LiteralPath (Join-Path $localBin 'riscv-none-elf-gcc.exe'))) {
        throw "Extraction succeeded but riscv-none-elf-gcc.exe was not found in $localBin"
    }
    $ver = Invoke-NativeFirstLine -FilePath (Join-Path $localBin 'riscv-none-elf-gcc.exe') -Arguments @('--version')
    Write-Log OK "Installed RISC-V GCC: $ver ($localBin)"
    return $localBin
}

# ==============================================================================
# MAIN EXECUTION
# ==============================================================================
Write-Host "=============================================================================================" -ForegroundColor Cyan
Write-Host "  SoC Studio - Native Windows Full-Stack Installer (No WSL)" -ForegroundColor Cyan
Write-Host "  Log file: $LogFile" -ForegroundColor DarkCyan
Write-Host "=============================================================================================" -ForegroundColor Cyan

Write-Log INFO "Session started (rev win-ps-v3, PowerShell $($PSVersionTable.PSVersion), Repo: $RepoRoot)"

try {
    # --------------------------------------------------------------------------
    # [1/6] Pre-flight System Checks
    # --------------------------------------------------------------------------
    Write-Log STEP "=== [1/6] Pre-flight System Checks ==="

    if (-not [Environment]::Is64BitOperatingSystem) {
        throw "64-bit Windows (x64) is required for OSS CAD Suite and RISC-V GCC."
    }
    $osVer = [Environment]::OSVersion.VersionString
    Write-Log OK "Operating System: $osVer (64-bit, Native Windows - no WSL)"

    $driveLetter = (Split-Path -Qualifier $ToolchainRoot).TrimEnd(':')
    $psDrive = Get-PSDrive -Name $driveLetter -ErrorAction SilentlyContinue
    if ($psDrive) {
        $freeGb = [math]::Round($psDrive.Free / 1GB, 2)
        if ($freeGb -lt 4) {
            Write-Log WARN "Low disk space on ${driveLetter}: ($freeGb GB free). At least 5 GB recommended."
        } else {
            Write-Log OK "Disk space on ${driveLetter}: $freeGb GB free"
        }
    }

    $tarCheck = Get-Command 'tar.exe' -ErrorAction SilentlyContinue
    if ($tarCheck) {
        Write-Log OK "Built-in tar.exe found: $($tarCheck.Source)"
    } else {
        Write-Log WARN "tar.exe not found; .tgz extraction requires Windows 10 1803+ or tar in PATH."
    }

    # --------------------------------------------------------------------------
    # [2/6] Auto-Detect / Select OSS CAD Suite
    # --------------------------------------------------------------------------
    Write-Log STEP "=== [2/6] OSS CAD Suite Detection & Selection ==="

    $selectedOss = $null

    if ($InstallNewOssCadSuite) {
        Write-Log INFO "-InstallNewOssCadSuite specified; downloading fresh OSS CAD Suite..."
        $selectedOss = Install-OssCadSuiteFresh
    } elseif ($OssCadSuitePath) {
        $selectedOss = Test-OssCadSuiteDir -DirPath $OssCadSuitePath
        if (-not $selectedOss) {
            throw "Provided -OssCadSuitePath '$OssCadSuitePath' does not contain bin\yosys.exe and nextpnr-himbaechel.exe / nextpnr-gowin.exe."
        }
        Write-Log OK "Using explicitly provided OSS CAD Suite: $($selectedOss.Root) ($($selectedOss.YosysVersion))"
    } else {
        $detectedList = @(Find-ExistingOssCadSuites)
        if ($detectedList.Count -gt 0) {
            Write-Log OK "Auto-detected $($detectedList.Count) existing OSS CAD Suite installation(s):"
            for ($i = 0; $i -lt $detectedList.Count; $i++) {
                $item = $detectedList[$i]
                Write-Host ("   [{0}] {1}" -f ($i + 1), $item.Root) -ForegroundColor White
                Write-Host ("       Yosys: {0} | PnR: {1} | gowin_pack: {2} | openFPGALoader: {3}" -f $item.YosysVersion, $item.NextpnrTool, $item.HasGowinPack, $item.HasLoader) -ForegroundColor DarkGray
            }

            if ($NonInteractive) {
                $selectedOss = $detectedList[0]
                Write-Log INFO "Non-interactive mode: selecting $($selectedOss.Root)"
            } else {
                Write-Host ""
                Write-Host "Choose OSS CAD Suite option:" -ForegroundColor Yellow
                Write-Host "  [1] Use existing detected OSS CAD Suite ($($detectedList[0].Root)) [Default]"
                if ($detectedList.Count -gt 1) {
                    Write-Host "  [2..$($detectedList.Count)] Pick another detected path above"
                }
                Write-Host "  [C] Enter a custom path to an existing oss-cad-suite folder"
                Write-Host "  [N] Download & install a new OSS CAD Suite into $DefaultOssDir"
                $rawChoice = Read-Host "Selection [1]"
                $choice = if ($null -eq $rawChoice) { '' } else { $rawChoice.Trim() }

                if ([string]::IsNullOrWhiteSpace($choice)) {
                    $selectedOss = $detectedList[0]
                } elseif ($choice -match '^\d+$' -and [int]$choice -ge 1 -and [int]$choice -le $detectedList.Count) {
                    $selectedOss = $detectedList[[int]$choice - 1]
                } elseif ($choice -ieq 'C') {
                    $rawCustom = Read-Host "Enter full path to existing oss-cad-suite folder"
                    $custom = if ($null -eq $rawCustom) { '' } else { $rawCustom.Trim() }
                    $selectedOss = Test-OssCadSuiteDir -DirPath $custom
                    if (-not $selectedOss) {
                        throw "Invalid OSS CAD Suite path '$custom'. Expected bin\yosys.exe and nextpnr inside."
                    }
                } elseif ($choice -ieq 'N') {
                    $selectedOss = Install-OssCadSuiteFresh
                } else {
                    throw "Unrecognized selection '$choice'."
                }
            }
        } else {
            Write-Log WARN "No existing OSS CAD Suite detected in standard Windows locations."
            if ($NonInteractive) {
                $selectedOss = Install-OssCadSuiteFresh
            } else {
                Write-Host ""
                Write-Host "Choose OSS CAD Suite option:" -ForegroundColor Yellow
                Write-Host "  [1] Download & install latest OSS CAD Suite (windows-x64) [Default]"
                Write-Host "  [2] Enter path to an existing oss-cad-suite folder on your PC"
                $rawChoice = Read-Host "Selection [1]"
                $choice = if ($null -eq $rawChoice) { '' } else { $rawChoice.Trim() }

                if ($choice -eq '2') {
                    $rawCustom = Read-Host "Enter full path to existing oss-cad-suite folder"
                    $custom = if ($null -eq $rawCustom) { '' } else { $rawCustom.Trim() }
                    $selectedOss = Test-OssCadSuiteDir -DirPath $custom
                    if (-not $selectedOss) {
                        throw "Invalid OSS CAD Suite path '$custom'. Expected bin\yosys.exe and nextpnr inside."
                    }
                } else {
                    $selectedOss = Install-OssCadSuiteFresh
                }
            }
        }
    }

    Write-Log OK "Selected OSS CAD Suite: $($selectedOss.Root)"
    Write-Log INFO "  Yosys: $($selectedOss.YosysVersion) | PnR: $($selectedOss.NextpnrTool) | gowin_pack: $($selectedOss.HasGowinPack) | openFPGALoader: $($selectedOss.HasLoader)"
    if ($selectedOss.UsedEnvPs1Fallback) {
        Write-Log INFO "  Verified Yosys via $($selectedOss.YosysProbeMethod)"
    } elseif ($selectedOss.YosysDiag) {
        Write-Log WARN "  Yosys probe details: $($selectedOss.YosysDiag)"
    }
    $env:OSS_CAD_SUITE_ROOT = $selectedOss.Root
    $env:OSS_CAD_SUITE_BIN = $selectedOss.Bin
    $env:YOSYSHQ_ROOT = $selectedOss.Root
    if ($selectedOss.HasSojDir) {
        $env:OPENFPGALOADER_SOJ_DIR = $selectedOss.SojDir
    }
    $ossPathAdd = @($selectedOss.Bin)
    if (Test-Path -LiteralPath $selectedOss.Lib -PathType Container) {
        $ossPathAdd += $selectedOss.Lib
    }
    $ossPy3Bin = Join-Path $selectedOss.Root 'py3bin'
    if (Test-Path -LiteralPath $ossPy3Bin -PathType Container) {
        $ossPathAdd += $ossPy3Bin
    }
    $env:PATH = "$env:PATH;$($ossPathAdd -join ';')"

    # --------------------------------------------------------------------------
    # [3/6] Node.js 22+, Git & GNU Make
    # --------------------------------------------------------------------------
    Write-Log STEP "=== [3/6] Checking Node.js 22+, Git & GNU Make ==="

    $nodeCmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue
    $nodeNeedsInstall = $true
    if ($nodeCmd) {
        $nVer = Invoke-NativeFirstLine -FilePath $nodeCmd.Source -Arguments @('-v')
        $nMajor = 0
        if ($nVer -match '^v(\d+)') { $nMajor = [int]$Matches[1] }
        if ($nMajor -ge 22) {
            Write-Log OK "Node.js found: $nVer ($($nodeCmd.Source))"
            $nodeNeedsInstall = $false
        } else {
            Write-Log WARN "Node.js $nVer found, but Node.js 22+ is required for built-in node:sqlite."
        }
    }
    if ($nodeNeedsInstall) {
        $installed = Install-ViaWinget -PackageId 'OpenJS.NodeJS.LTS' -Label 'Node.js LTS (22+)'
        if (-not $installed) {
            Write-Log WARN "Download Node.js 22+ manually from https://nodejs.org/"
        }
    }

    $gitCmd = Get-Command 'git.exe' -ErrorAction SilentlyContinue
    if (-not $gitCmd) {
        Install-ViaWinget -PackageId 'Git.Git' -Label 'Git for Windows' | Out-Null
    } else {
        $gitVer = Invoke-NativeFirstLine -FilePath $gitCmd.Source -Arguments @('--version')
        Write-Log OK "Git found: $gitVer"
    }

    $makeDir = Find-GnuMakeDir
    if (-not $makeDir) {
        if (Install-ViaWinget -PackageId 'ezwinports.make' -Label 'GNU Make') {
            $makeDir = Find-GnuMakeDir
        }
    }
    if ($makeDir) {
        Write-Log OK "GNU Make found in: $makeDir"
        if ($env:PATH -notlike "*$makeDir*") {
            $env:PATH = "$makeDir;$env:PATH"
        }
    } else {
        Write-Log WARN "GNU Make not found yet. LiteX BIOS builds need make.exe (install via: winget install ezwinports.make)."
    }

    # --------------------------------------------------------------------------
    # [4/6] Isolated Python 3 Virtualenv & LiteX Stack
    # --------------------------------------------------------------------------
    Write-Log STEP "=== [4/6] Setting up Python Virtualenv & LiteX Stack ==="

    # Prevent OSS CAD Suite's bundled Python (if environment.ps1 was sourced earlier)
    # from shadowing or breaking our isolated LiteX virtualenv.
    if (Get-EnvValue 'PYTHONHOME') {
        Write-Log INFO "Clearing PYTHONHOME for isolated LiteX venv"
        Remove-Item Env:\PYTHONHOME -ErrorAction SilentlyContinue
    }
    if (Get-EnvValue 'PYTHONPATH') {
        Write-Log INFO "Clearing PYTHONPATH for isolated LiteX venv"
        Remove-Item Env:\PYTHONPATH -ErrorAction SilentlyContinue
    }

    $pyInfo = Find-RealPython
    if (-not $pyInfo) {
        Write-Log WARN "No real Python 3.10+ found. Attempting winget install..."
        if (Install-ViaWinget -PackageId 'Python.Python.3.12' -Label 'Python 3.12') {
            $pyInfo = Find-RealPython
        }
    }
    if (-not $pyInfo) {
        throw "Real Python 3.10+ is required (Microsoft Store stub ignored). Install from https://www.python.org/downloads/ with 'Add Python to PATH' checked."
    }
    Write-Log OK "Base Python: $($pyInfo.Version) ($($pyInfo.Path))"

    $venvPython = Join-Path $VenvDir 'Scripts\python.exe'
    $venvPython3 = Join-Path $VenvDir 'Scripts\python3.exe'
    $venvScripts = Join-Path $VenvDir 'Scripts'

    if (-not (Test-Path -LiteralPath $venvPython)) {
        Write-Log INFO "Creating isolated virtualenv at $VenvDir..."
        & $pyInfo.Path -m venv $VenvDir
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $venvPython)) {
            throw "Failed creating Python venv at $VenvDir"
        }
    } else {
        Write-Log OK "Reusing existing Python venv: $VenvDir"
    }

    # Ensure python3.exe exists inside the venv so LiteX Makefiles calling `python3`
    # do not fall through to OSS CAD Suite's lib\python3.exe (which lacks litex).
    if (-not (Test-Path -LiteralPath $venvPython3)) {
        Copy-Item -LiteralPath $venvPython -Destination $venvPython3 -Force
        Write-Log OK "Created venv alias: $venvPython3"
    }

    Write-Log INFO "Upgrading pip, setuptools, wheel..."
    & $venvPython -m pip install --upgrade pip setuptools wheel
    if ($LASTEXITCODE -ne 0) {
        throw "Failed upgrading pip/setuptools/wheel"
    }

    $pipPackages = @(
        'meson',
        'ninja',
        'pyserial',
        'requests',
        'migen',
        'litex',
        'litex-boards',
        'pythondata-cpu-picorv32',
        'pythondata-cpu-vexriscv',
        'pythondata-software-compiler_rt',
        'pythondata-software-picolibc',
        'apycula'
    )
    Write-Log INFO "Installing LiteX packages: $($pipPackages -join ', ')"
    Invoke-WithRetry -Label 'pip install LiteX stack' -MaxAttempts 2 -DelaySeconds 4 -Action {
        & $venvPython -m pip install --no-cache-dir @pipPackages
        if ($LASTEXITCODE -ne 0) {
            throw "pip exited with code $LASTEXITCODE"
        }
    }

    $litexVerify = Invoke-NativeProbe -FilePath $venvPython -Arguments @('-c', 'import migen, litex, litex_boards.platforms.sipeed_tang_nano_9k as p; print(p.Platform(toolchain="apicula").device)')
    if ($litexVerify.ExitCode -ne 0) {
        $errText = if ($litexVerify.StdErr) { $litexVerify.StdErr } elseif ($litexVerify.Error) { $litexVerify.Error } else { $litexVerify.StdOut }
        throw "LiteX smoke test failed (exit $($litexVerify.ExitCode)): $errText"
    }
    Write-Log OK "LiteX verified for Sipeed Tang Nano 9K ($($litexVerify.FirstLine))"

    # --------------------------------------------------------------------------
    # [5/6] xPack GNU RISC-V Embedded GCC
    # --------------------------------------------------------------------------
    Write-Log STEP "=== [5/6] Detecting / Installing xPack RISC-V GCC (win32-x64) ==="
    $riscvBin = Ensure-RiscvGcc
    $env:PATH = "$venvScripts;$riscvBin;$env:PATH"

    # Optional npm install for app dependencies
    if (-not $SkipNpmInstall -and (Test-Path -LiteralPath (Join-Path $RepoRoot 'package.json'))) {
        $npmCmd = Get-Command 'npm.cmd' -ErrorAction SilentlyContinue
        if ($npmCmd) {
            Write-Log INFO "Installing Node.js dependencies (npm install) in $RepoRoot..."
            Push-Location $RepoRoot
            try {
                & $npmCmd.Source install
                if ($LASTEXITCODE -ne 0) {
                    Write-Log WARN "npm install exited with code $LASTEXITCODE (you can re-run npm install manually)."
                } else {
                    Write-Log OK "npm install completed."
                }
            } finally {
                Pop-Location
            }
        }
    }

    # --------------------------------------------------------------------------
    # [6/6] Write env.ps1 / env.cmd, Persist User Env & Run Strict Verification
    # --------------------------------------------------------------------------
    Write-Log STEP "=== [6/6] Generating Environment Profiles & Running Verification ==="

    $makePathEntry = if ($makeDir) { $makeDir } else { '' }
    # Order matters on Windows (prevents 0xC0000139 STATUS_ENTRYPOINT_NOT_FOUND):
    # 1. LiteX venv\Scripts first so venv python.exe / gowin_pack.exe win.
    # 2. OSS CAD Suite bin/lib/py3bin BEFORE riscv-gcc\bin so yosys.exe and
    #    nextpnr-himbaechel.exe load their own MinGW DLLs from oss-cad-suite\lib.
    #    (riscv-none-elf-gcc.exe still resolves its own DLLs from its own directory.)
    $pathParts = @($venvScripts, $selectedOss.Bin)
    if (Test-Path -LiteralPath $selectedOss.Lib -PathType Container) {
        $pathParts += $selectedOss.Lib
    }
    $ossPy3BinPath = Join-Path $selectedOss.Root 'py3bin'
    if (Test-Path -LiteralPath $ossPy3BinPath -PathType Container) {
        $pathParts += $ossPy3BinPath
    }
    $pathParts += $riscvBin
    if ($makePathEntry) { $pathParts += $makePathEntry }
    $pathPrefix = ($pathParts | Select-Object -Unique) -join ';'

    $sojLinePs1 = if ($selectedOss.HasSojDir) { "`$env:OPENFPGALOADER_SOJ_DIR = `"$($selectedOss.SojDir)`"" } else { '# OPENFPGALOADER_SOJ_DIR not present' }
    $sojLineCmd = if ($selectedOss.HasSojDir) { "set `"OPENFPGALOADER_SOJ_DIR=$($selectedOss.SojDir)`"" } else { 'REM OPENFPGALOADER_SOJ_DIR not present' }

    $envPs1 = Join-Path $ToolchainRoot 'env.ps1'
    $envPs1Content = @"
# Auto-generated by SoC Studio scripts\install_windows.ps1
Remove-Item Env:\PYTHONHOME -ErrorAction SilentlyContinue
Remove-Item Env:\PYTHONPATH -ErrorAction SilentlyContinue
`$env:ECS_TOOLCHAIN_ROOT = "$ToolchainRoot"
`$env:OSS_CAD_SUITE_ROOT = "$($selectedOss.Root)"
`$env:OSS_CAD_SUITE_BIN  = "$($selectedOss.Bin)"
`$env:YOSYSHQ_ROOT       = "$($selectedOss.Root)"
$sojLinePs1
`$env:LITEX_PYTHON       = "$venvPython"
`$env:LITEX_VENV_BIN     = "$venvScripts"
`$env:PYTHONUTF8         = "1"
`$env:PATH = "$pathPrefix;`$env:PATH"
"@
    Set-Content -LiteralPath $envPs1 -Value $envPs1Content -Encoding UTF8
    Write-Log OK "Wrote PowerShell profile: $envPs1"

    $envCmd = Join-Path $ToolchainRoot 'env.cmd'
    $envCmdContent = @"
@echo off
REM Auto-generated by SoC Studio scripts\install_windows.ps1
set "PYTHONHOME="
set "PYTHONPATH="
set "ECS_TOOLCHAIN_ROOT=$ToolchainRoot"
set "OSS_CAD_SUITE_ROOT=$($selectedOss.Root)"
set "OSS_CAD_SUITE_BIN=$($selectedOss.Bin)"
set "YOSYSHQ_ROOT=$($selectedOss.Root)"
$sojLineCmd
set "LITEX_PYTHON=$venvPython"
set "LITEX_VENV_BIN=$venvScripts"
set "PYTHONUTF8=1"
set "PATH=$pathPrefix;%PATH%"
"@
    Set-Content -LiteralPath $envCmd -Value $envCmdContent -Encoding ASCII
    Write-Log OK "Wrote CMD profile: $envCmd"

    if (-not $SkipUserEnvPersist) {
        $doPersist = $true
        if (-not $NonInteractive) {
            $rawAns = Read-Host "Save User environment variables so SoC Studio auto-detects everything? [Y/n]"
            $ans = if ($null -eq $rawAns) { '' } else { $rawAns.Trim() }
            if ($ans -ieq 'n') { $doPersist = $false }
        }
        if ($doPersist) {
            [Environment]::SetEnvironmentVariable('ECS_TOOLCHAIN_ROOT', $ToolchainRoot, 'User')
            [Environment]::SetEnvironmentVariable('OSS_CAD_SUITE_ROOT', $selectedOss.Root, 'User')
            [Environment]::SetEnvironmentVariable('OSS_CAD_SUITE_BIN', $selectedOss.Bin, 'User')
            [Environment]::SetEnvironmentVariable('YOSYSHQ_ROOT', $selectedOss.Root, 'User')
            if ($selectedOss.HasSojDir) {
                [Environment]::SetEnvironmentVariable('OPENFPGALOADER_SOJ_DIR', $selectedOss.SojDir, 'User')
            }
            [Environment]::SetEnvironmentVariable('LITEX_PYTHON', $venvPython, 'User')
            [Environment]::SetEnvironmentVariable('LITEX_VENV_BIN', $venvScripts, 'User')
            [Environment]::SetEnvironmentVariable('PYTHONUTF8', '1', 'User')

            $existingUserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
            if (-not $existingUserPath) { $existingUserPath = '' }
            $userSegments = New-Object System.Collections.Generic.List[string]
            foreach ($seg in ($pathParts + ($existingUserPath -split ';'))) {
                $t = $seg.Trim()
                if (-not $t) { continue }
                if (-not ($userSegments | Where-Object { $_ -ieq $t })) {
                    $userSegments.Add($t)
                }
            }
            [Environment]::SetEnvironmentVariable('Path', ($userSegments -join ';'), 'User')
            Write-Log OK "Saved User environment variables & updated User PATH (restart terminal to apply everywhere)."
        }
    }

    $checkerPath = Join-Path $ScriptDir 'check_deps_windows.ps1'
    if (Test-Path -LiteralPath $checkerPath) {
        $global:LASTEXITCODE = 0
        & $checkerPath -Strict -OssCadSuitePath $selectedOss.Root
        if ($LASTEXITCODE -ne 0) {
            Write-Log WARN "Some checks failed - review the table above and $LogFile."
            exit $LASTEXITCODE
        }
    } else {
        Write-Log WARN "Checker script not found at $checkerPath"
    }

    Write-Host ""
    Write-Host "=============================================================================================" -ForegroundColor Green
    Write-Host "  Installation Complete! (Native Windows - No WSL)" -ForegroundColor Green
    Write-Host "  Next steps:" -ForegroundColor White
    Write-Host "    1. Open a NEW PowerShell window (or run: . `"$envPs1`")" -ForegroundColor White
    Write-Host "    2. cd `"$RepoRoot`"" -ForegroundColor White
    Write-Host "    3. npm run dev" -ForegroundColor White
    Write-Host "    4. Open http://localhost:3000 -> Settings -> Re-Check Toolchain" -ForegroundColor White
    Write-Host "  Full log saved to: $LogFile" -ForegroundColor DarkGray
    Write-Host "=============================================================================================" -ForegroundColor Green
} catch {
    $lineNo = if ($_.InvocationInfo) { $_.InvocationInfo.ScriptLineNumber } else { '?' }
    Write-Log ERROR "Installation failed at line ${lineNo}: $($_.Exception.Message)"
    if (Test-Path -LiteralPath $LogFile) {
        Write-Host ""
        Write-Host "[TRACE] Last 25 lines of ${LogFile}:" -ForegroundColor Yellow
        Get-Content -LiteralPath $LogFile -Tail 25 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }
    }
    exit 1
} finally {
    if (Test-Path -LiteralPath $TempDir) {
        Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
