param(
    [ValidateRange(1024, 65535)][int]$WebPort = 9080,
    [ValidateRange(1024, 65535)][int]$DbPort = 55432,
    [ValidateRange(1024, 65535)][int]$ModelPort = 9081,
    [string]$DataDir,
    [switch]$NoBrowser,
    [switch]$Rebuild,
    [switch]$Stop,
    [string]$WatchToken,
    [int]$LauncherPid,
    [long]$LaunchTime
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($env:CF_WEB_PORT -and -not $PSBoundParameters.ContainsKey('WebPort')) { $WebPort = [int]$env:CF_WEB_PORT }
if ($env:CF_DB_PORT -and -not $PSBoundParameters.ContainsKey('DbPort')) { $DbPort = [int]$env:CF_DB_PORT }
if ($WebPort -lt 1024 -or $WebPort -gt 65535 -or $DbPort -lt 1024 -or $DbPort -gt 65535 -or
    $WebPort -eq $DbPort -or $ModelPort -eq $WebPort -or $ModelPort -eq $DbPort) {
    throw 'Use three different ports in the range 1024 to 65535.'
}
if (-not $DataDir) { $DataDir = Join-Path $root 'data' }
$DataDir = [IO.Path]::GetFullPath($DataDir)
$pgBin = Join-Path $root 'tools/postgresql/bin'
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$pgData = Join-Path $DataDir 'postgres'
$logs = Join-Path $DataDir 'logs'
$dbLog = Join-Path $logs 'postgres.log'
$dbStartError = Join-Path $logs 'postgres-start.err.log'
$schemaLog = Join-Path $logs 'schema.log'
$apiOut = Join-Path $logs 'backend.out.log'
$apiError = Join-Path $logs 'backend.err.log'
$backendExe = Join-Path $root 'build/backend/Release/cf_guide.exe'
$webRoot = Join-Path $root 'frontend/dist'
$pidFile = Join-Path $DataDir 'backend.pid'
$modelPidFile = Join-Path $DataDir 'model.pid'
$modelExe = Join-Path $root 'tools/llama.cpp/llama-server.exe'
$modelWeights = Join-Path $root 'data/models/Qwen3.5-4B-Q4_K_M.gguf'
$identityFile = Join-Path $DataDir 'instance-id'
$passwordFile = Join-Path $DataDir 'db-password'
$ownerFile = Join-Path $DataDir 'launcher.token'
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

function Get-OwnedBackend([string]$Identity) {
    $instanceArgument = '\s' + [regex]::Escape($Identity) + '(?:\s+\d+)?\s*$'
    foreach ($details in Get-CimInstance Win32_Process -Filter "Name = 'cf_guide.exe'") {
        if ($details.ExecutablePath -eq $backendExe -and $details.CommandLine -match $instanceArgument) {
            Get-Process -Id $details.ProcessId -ErrorAction SilentlyContinue
        }
    }
}

function Get-OwnedModel([int]$Port = 0) {
    if (-not (Test-Path -LiteralPath $modelPidFile)) { return }
    try {
        $record = Get-Content -Raw -LiteralPath $modelPidFile | ConvertFrom-Json
        if (($Port -ne 0 -and $record.port -ne $Port) -or $record.id -le 0) { return }
        $running = Get-Process -Id $record.id -ErrorAction SilentlyContinue
        if ($running -and $running.Path -eq $modelExe -and
            $running.StartTime.ToUniversalTime().Ticks.ToString() -eq $record.started) { $running }
    } catch {}
}

function Get-LauncherChild([string]$Executable, [string]$ArgumentPattern) {
    if (-not $WatchToken -or $LauncherPid -le 0 -or $LaunchTime -le 0) { return }
    $name = Split-Path -Leaf $Executable
    foreach ($details in Get-CimInstance Win32_Process -Filter "Name = '$name' AND ParentProcessId = $LauncherPid") {
        if ($details.ExecutablePath -eq $Executable -and $details.CommandLine -match $ArgumentPattern -and
            $details.CreationDate.ToUniversalTime().Ticks -ge $LaunchTime) {
            Get-Process -Id $details.ProcessId -ErrorAction SilentlyContinue
        }
    }
}

function Stop-Project([string]$Identity) {
    # The window can close between starting llama-server and writing model.pid.
    $modelArguments = '\s--port\s+' + $ModelPort + '\s+--alias\s+qwen-feedback\s'
    $services = @(Get-OwnedBackend $Identity) + @(Get-OwnedModel) + @(Get-LauncherChild $modelExe $modelArguments)
    foreach ($service in $services | Sort-Object Id -Unique) {
        if ($service.HasExited) { continue }
        Stop-Process -InputObject $service
        if (-not $service.WaitForExit(5000)) { throw "Could not stop project process $($service.ProcessName)." }
    }
    if (Test-Path -LiteralPath (Join-Path $pgData 'PG_VERSION')) {
        $startArguments = '\s-D\s+"' + [regex]::Escape($pgData) + '".*\sstart\s*$'
        foreach ($startup in Get-LauncherChild $pgCtl $startArguments) {
            if (-not $startup.WaitForExit(25000)) { throw "PostgreSQL is still starting. See $dbLog" }
        }
        & $pgCtl -D $pgData status *> $null
        if ($LASTEXITCODE -eq 0) {
            & $pgCtl -D $pgData -w -t 20 -m fast stop
            if ($LASTEXITCODE -ne 0) { throw "Could not stop PostgreSQL. See $dbLog" }
        }
    }
    foreach ($record in $pidFile, $modelPidFile, $ownerFile) {
        if (Test-Path -LiteralPath $record) { Remove-Item -LiteralPath $record }
    }
    Write-Output 'Codeforces Practice Guide stopped.'
}

function Start-LocalModel([int]$Port) {
    if (-not (Test-Path -LiteralPath $modelExe) -or -not (Test-Path -LiteralPath $modelWeights)) { return }
    if (Get-OwnedModel $Port) { return }
    try {
        $existing = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/v1/models" -TimeoutSec 2
        if ($existing.data.id -contains 'qwen-feedback') { return }
    } catch {}
    try {
        Assert-PortFree $Port
        $modelArguments = '-m "{0}" --host 127.0.0.1 --port {1} --alias qwen-feedback -c 4096 -np 1 -ngl 99 -b 512 -ub 256 --no-webui --reasoning off' -f $modelWeights,$Port
        $model = Start-Process -FilePath $modelExe -ArgumentList $modelArguments -WindowStyle Hidden -PassThru -WorkingDirectory (Split-Path $modelExe -Parent) -RedirectStandardOutput (Join-Path $logs 'model.out.log') -RedirectStandardError (Join-Path $logs 'model.err.log')
        @{
            id = $model.Id
            port = $Port
            started = $model.StartTime.ToUniversalTime().Ticks.ToString()
        } | ConvertTo-Json -Compress | Set-Content -LiteralPath $modelPidFile -Encoding ascii
    } catch {
        Write-Warning "Local model could not be started on port $Port. See $logs"
    }
}

if (-not (Test-Path -LiteralPath $pgCtl)) { throw 'PostgreSQL is missing from tools/postgresql/.' }

$hashProvider = [Security.Cryptography.SHA256]::Create()
try {
    $hash = [BitConverter]::ToString($hashProvider.ComputeHash([Text.Encoding]::UTF8.GetBytes($DataDir.ToLowerInvariant())))
} finally { $hashProvider.Dispose() }
$mutex = [Threading.Mutex]::new($false, "Local\CFGuide-$hash")
$ownsMutex = $false
$process = $null
$lifetime = $null
$watcher = $null
$previousPgPassword = $env:PGPASSWORD
try {
    if ($WatchToken) {
        if ($WatchToken -cnotmatch '^[0-9a-f]{32}$') { throw 'Invalid launcher token.' }
        $ownerLifetime = $null
        if ([Threading.Mutex]::TryOpenExisting("Local\CFGuide-Run-$WatchToken", [ref]$ownerLifetime)) {
            try {
                try { [void]$ownerLifetime.WaitOne() } catch [Threading.AbandonedMutexException] {}
                $ownerLifetime.ReleaseMutex()
            } finally { $ownerLifetime.Dispose() }
        }
        $Stop = $true
    }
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
    if ($Stop) {
        if ($WatchToken -and (-not (Test-Path -LiteralPath $ownerFile) -or
            (Get-Content -Raw -LiteralPath $ownerFile).Trim() -cne $WatchToken)) {
            return
        }
        Stop-Project $identity
        return
    }

    $health = Get-Health
    if ($health -and $health.instance -eq $identity) {
        if ($Rebuild) { throw 'Run Start.cmd -Stop before rebuilding the running application.' }
    } else {
        Assert-PortFree $WebPort
        if ($Rebuild -or -not (Test-Path -LiteralPath $backendExe) -or
            -not (Test-Path -LiteralPath (Join-Path $webRoot 'index.html'))) {
            & (Join-Path $PSScriptRoot 'Build.ps1')
        }

        $token = [guid]::NewGuid().ToString('N')
        $lifetime = [Threading.Mutex]::new($true, "Local\CFGuide-Run-$token")
        $token | Set-Content -LiteralPath $ownerFile -Encoding ascii
        # A hidden watcher survives console close and waits for the launcher's mutex to be released or abandoned.
        $scriptPath = $PSCommandPath.Replace("'", "''")
        $dataPath = $DataDir.Replace("'", "''")
        $launchTimeTicks = [DateTime]::UtcNow.Ticks
        $watchCommand = "& '$scriptPath' -DataDir '$dataPath' -WebPort $WebPort -DbPort $DbPort -ModelPort $ModelPort" +
            " -WatchToken $token -LauncherPid $PID -LaunchTime $launchTimeTicks"
        $encodedWatch = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($watchCommand))
        $watcherArgs = '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $encodedWatch
        $watcher = Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -PassThru -ArgumentList $watcherArgs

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
            # Keep PostgreSQL clear of the launcher's console close event so the watcher can shut it down cleanly.
            $dbStartArguments = '-D "{0}" -l "{1}" -w -t 20 -o "-h 127.0.0.1 -p {2}" start' -f $pgData,$dbLog,$DbPort
            $dbStartup = Start-Process -FilePath $pgCtl -ArgumentList $dbStartArguments -WindowStyle Hidden -PassThru -RedirectStandardError $dbStartError
            try {
                $null = $dbStartup.Handle
                Wait-Process -InputObject $dbStartup
                if ($dbStartup.ExitCode -ne 0) { throw "PostgreSQL startup failed. See $dbStartError and $dbLog" }
            } finally { $dbStartup.Dispose() }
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
            ArgumentList = ('{0} {1} "{2}" {3} {4}' -f $WebPort, $DbPort, $webRoot, $identity, $ModelPort)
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

    $activeModelPort = if ($health.modelPort) { $health.modelPort } else { $ModelPort }
    Start-LocalModel $activeModelPort
    Write-Output "Codeforces Practice Guide: $url"
    if (-not $NoBrowser) { Start-Process $url }
    if ($process) {
        $mutex.ReleaseMutex()
        $ownsMutex = $false
        Write-Output 'Press Ctrl+C or close this terminal to stop the project.'
        Wait-Process -InputObject $process
    }
} catch {
    if ($WatchToken) {
        $_.Exception.Message | Add-Content -LiteralPath (Join-Path $logs 'shutdown.err.log')
    }
    Write-Error ($_.Exception.Message) -ErrorAction Continue
    exit 1
} finally {
    $env:PGPASSWORD = $previousPgPassword
    if ($ownsMutex) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
    if ($lifetime) {
        $lifetime.ReleaseMutex()
        $lifetime.Dispose()
    }
    if ($watcher) {
        [void]$watcher.WaitForExit(35000)
        $watcher.Dispose()
    }
}
