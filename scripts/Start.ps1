param(
    [ValidateRange(1024, 65535)][int]$WebPort = 9080,
    [ValidateRange(1024, 65535)][int]$DbPort = 55432,
    [string]$DataDir,
    [switch]$NoBrowser,
    [switch]$Rebuild,
    [switch]$Stop
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($env:CF_WEB_PORT -and -not $PSBoundParameters.ContainsKey('WebPort')) { $WebPort = [int]$env:CF_WEB_PORT }
if ($env:CF_DB_PORT -and -not $PSBoundParameters.ContainsKey('DbPort')) { $DbPort = [int]$env:CF_DB_PORT }
if ($WebPort -lt 1024 -or $WebPort -gt 65535 -or $DbPort -lt 1024 -or $DbPort -gt 65535 -or $WebPort -eq $DbPort) {
    throw 'Use two different ports in the range 1024 to 65535.'
}
if (-not $DataDir) { $DataDir = Join-Path $root 'data' }
$DataDir = [IO.Path]::GetFullPath($DataDir)
$pgBin = Join-Path $root 'tools/postgresql/bin'
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$pgData = Join-Path $DataDir 'postgres'
$logs = Join-Path $DataDir 'logs'
$dbLog = Join-Path $logs 'postgres.log'
$schemaLog = Join-Path $logs 'schema.log'
$apiOut = Join-Path $logs 'backend.out.log'
$apiError = Join-Path $logs 'backend.err.log'
$backendExe = Join-Path $root 'build/backend/Release/cf_guide.exe'
$webRoot = Join-Path $root 'frontend/dist'
$pidFile = Join-Path $DataDir 'backend.pid'
$identityFile = Join-Path $DataDir 'instance-id'
$passwordFile = Join-Path $DataDir 'db-password'
$url = "http://127.0.0.1:$WebPort"

function Get-Health {
    try { Invoke-RestMethod -Uri "$url/healthz" -TimeoutSec 2 } catch { $null }
}

function Assert-PortFree([int]$Port) {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    $listener.ExclusiveAddressUse = $true
    try { $listener.Start() }
    catch { throw "Port $Port is already in use. Choose a different local port." }
    finally { $listener.Stop() }
}

if (-not (Test-Path -LiteralPath $pgCtl)) { throw 'PostgreSQL is missing from tools/postgresql/.' }

$hashProvider = [Security.Cryptography.SHA256]::Create()
try {
    $hash = [BitConverter]::ToString($hashProvider.ComputeHash([Text.Encoding]::UTF8.GetBytes($DataDir.ToLowerInvariant())))
} finally { $hashProvider.Dispose() }
$mutex = [Threading.Mutex]::new($false, "Local\CFGuide-$hash")
$ownsMutex = $false
$startedDb = $false
$process = $null
$previousPgPassword = $env:PGPASSWORD
try {
    try { $ownsMutex = $mutex.WaitOne([TimeSpan]::FromMinutes(5)) }
    catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) { throw 'Another start or stop operation is still running.' }

    if ($Stop -and -not (Test-Path -LiteralPath $identityFile)) { return }
    New-Item -ItemType Directory -Force -Path $DataDir, $logs | Out-Null
    if (-not (Test-Path -LiteralPath $identityFile)) {
        [guid]::NewGuid().ToString('N') | Set-Content -LiteralPath $identityFile -Encoding ascii
    }
    $identity = (Get-Content -Raw -LiteralPath $identityFile).Trim()
    if ($identity -notmatch '^[0-9a-f]{32}$') { throw 'The local instance-id file is invalid.' }
    $health = Get-Health

    if ($Stop) {
        if ($health -and $health.instance -eq $identity -and (Test-Path -LiteralPath $pidFile)) {
            $appPid = [int](Get-Content -LiteralPath $pidFile)
            $ownedApp = Get-Process -Id $appPid -ErrorAction SilentlyContinue
            if ($ownedApp -and $ownedApp.Path -eq $backendExe) { Stop-Process -Id $appPid }
        }
        if (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) {
            & $pgCtl -D $pgData status *> $null
            if ($LASTEXITCODE -eq 0) {
                & $pgCtl -D $pgData -w -m fast stop
                if ($LASTEXITCODE -ne 0) { throw "Could not stop PostgreSQL. See $dbLog" }
            }
        }
        return
    }

    if ($health -and $health.instance -eq $identity) {
        if ($Rebuild) { throw 'Run Start.cmd -Stop before rebuilding the running application.' }
    } else {
        Assert-PortFree $WebPort
        if ($Rebuild -or -not (Test-Path -LiteralPath $backendExe) -or
            -not (Test-Path -LiteralPath (Join-Path $webRoot 'index.html'))) {
            & (Join-Path $PSScriptRoot 'Build.ps1')
        }

        if (-not (Test-Path -LiteralPath $passwordFile)) {
            if (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) {
                throw "The PostgreSQL cluster exists, but its password file is missing. See $DataDir"
            }
            [guid]::NewGuid().ToString('N') | Set-Content -LiteralPath $passwordFile -Encoding ascii
        }
        $env:PGPASSWORD = (Get-Content -Raw -LiteralPath $passwordFile).Trim()
        if (-not (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION'))) {
            $pgInit = @('-D', $pgData, '-U', 'cf_guide', '--auth=scram-sha-256',
                        "--pwfile=$passwordFile", '--locale=C', '--encoding=UTF8')
            & (Join-Path $pgBin 'initdb.exe') @pgInit
            if ($LASTEXITCODE -ne 0) { throw "PostgreSQL initialization failed in $pgData" }
        }

        & $pgCtl -D $pgData status *> $null
        if ($LASTEXITCODE -ne 0) {
            Assert-PortFree $DbPort
            & $pgCtl -D $pgData -l $dbLog -w -t 20 -o "-h 127.0.0.1 -p $DbPort" start
            if ($LASTEXITCODE -ne 0) { throw "PostgreSQL startup failed. See $dbLog" }
            $startedDb = $true
        }
        $connection = @('-X', '-w', '-h', '127.0.0.1', '-p', "$DbPort", '-U', 'cf_guide', '-d', 'postgres')
        $psql = Join-Path $pgBin 'psql.exe'
        $actualDir = & $psql @connection -At -c 'SHOW data_directory' 2> $schemaLog
        if ($LASTEXITCODE -ne 0 -or -not $actualDir -or
            [IO.Path]::GetFullPath($actualDir) -ne [IO.Path]::GetFullPath($pgData)) {
            throw "Port $DbPort is not serving this project's database. See $schemaLog"
        }
        $schemaArgs = @('-q', '-v', 'ON_ERROR_STOP=1', '-c', 'SET client_min_messages TO WARNING',
                        '-f', (Join-Path $root 'schema.sql'))
        & $psql @connection @schemaArgs *> $schemaLog
        if ($LASTEXITCODE -ne 0) { throw "Schema setup failed. See $schemaLog" }

        $processOptions = @{
            FilePath = $backendExe
            ArgumentList = ('{0} {1} "{2}" {3}' -f $WebPort, $DbPort, $webRoot, $identity)
            WorkingDirectory = $root
            WindowStyle = 'Hidden'
            PassThru = $true
            RedirectStandardOutput = $apiOut
            RedirectStandardError = $apiError
        }
        $process = Start-Process @processOptions
        $process.Id | Set-Content -LiteralPath $pidFile -Encoding ascii
        $deadline = [DateTime]::UtcNow.AddSeconds(25)
        do {
            if ($process.HasExited) { throw "Backend exited during startup. See $apiOut and $apiError" }
            Start-Sleep -Milliseconds 300
            $health = Get-Health
        } until (($health -and $health.instance -eq $identity) -or [DateTime]::UtcNow -gt $deadline)
        if (-not $health -or $health.instance -ne $identity) { throw "Backend did not become ready. See $apiOut and $apiError" }
    }

    Write-Output "Codeforces Practice Guide: $url"
    if (-not $NoBrowser) { Start-Process $url }
} catch {
    if ($process -and -not $process.HasExited) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue }
    if ($startedDb) { & $pgCtl -D $pgData -w -m fast stop }
    Write-Error ($_.Exception.Message) -ErrorAction Continue
    exit 1
} finally {
    $env:PGPASSWORD = $previousPgPassword
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
