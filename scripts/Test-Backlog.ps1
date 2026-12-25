param([ValidateRange(0, 900)][int]$PreviewSeconds = 0, [switch]$IncludeReview, [string]$OutputDir)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$bin = Join-Path $root 'tools/postgresql/bin'
$output = if ($OutputDir) { (Resolve-Path -LiteralPath $OutputDir).Path } else { Join-Path $root 'build' }
$backend = Join-Path $output 'backend/Release/cf_guide.exe'
$webRoot = if ($OutputDir) { Join-Path $output 'frontend' } else { Join-Path $root 'frontend/dist' }
if (-not (Test-Path -LiteralPath $backend)) { throw 'Run scripts/Build.ps1 first.' }

function Get-FreePort {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    try { $listener.Start(); $listener.LocalEndpoint.Port } finally { $listener.Stop() }
}

function Invoke-TestSql([string]$Sql) {
    & "$bin/psql.exe" @connection -c $Sql
    if ($LASTEXITCODE) { throw 'Test SQL failed.' }
}

function Assert-Result([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

$instance = [guid]::NewGuid().ToString('N')
$build = (Resolve-Path -LiteralPath (Join-Path $root 'build')).Path
$temp = (New-Item -ItemType Directory -Path (Join-Path $build "test-$instance")).FullName
$cluster = Join-Path $temp 'postgres'
$previousPassword = $env:PGPASSWORD
$previousOrigin = $env:CF_API_ORIGIN
$previousDeepSeekPort = $env:CF_DEEPSEEK_TEST_PORT
$service = $null
try {
    $env:CF_API_ORIGIN = 'http://127.0.0.1:1'
    $env:PGPASSWORD = [guid]::NewGuid().ToString('N')
    $env:PGPASSWORD | Set-Content -LiteralPath "$temp/password" -Encoding ascii
    & "$bin/initdb.exe" -D $cluster -U cf_guide --auth=scram-sha-256 "--pwfile=$temp/password" --locale=C --encoding=UTF8 --no-sync -c max_connections=20 -c shared_buffers=8MB
    if ($LASTEXITCODE) { throw 'Test initdb failed.' }
    $dbPort = Get-FreePort
    & "$bin/pg_ctl.exe" -D $cluster -l "$temp/postgres.log" -w -o "-h 127.0.0.1 -p $dbPort" start
    if ($LASTEXITCODE) { throw 'Test database failed to start.' }
    $connection = @('-X', '-w', '-q', '-h', '127.0.0.1', '-p', "$dbPort", '-U', 'cf_guide',
                    '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', 'SET client_min_messages TO WARNING')
    # The launcher reapplies the schema on every start.
    foreach ($pass in 1,2) {
        & "$bin/psql.exe" @connection -f "$root/schema.sql"
        if ($LASTEXITCODE) { throw "Schema pass $pass failed." }
    }
    $webPort = Get-FreePort
    do { $mockPort = Get-FreePort } while ($mockPort -eq $webPort)
    $env:CF_DEEPSEEK_TEST_PORT = "$mockPort"
    if ($IncludeReview) { $env:CF_API_ORIGIN = "http://127.0.0.1:$mockPort" }
    $url = "http://127.0.0.1:$webPort"
    $service = Start-Process -FilePath $backend -WindowStyle Hidden -WorkingDirectory $temp -PassThru `
        -ArgumentList "$webPort $dbPort `"$webRoot`" $instance $mockPort" `
        -RedirectStandardOutput "$temp/backend.log" -RedirectStandardError "$temp/backend.err"
    $health = $null
    for ($i = 0; $i -lt 30 -and -not $service.HasExited; $i++) {
        try { $health = Invoke-RestMethod "$url/healthz" -TimeoutSec 2; break }
        catch { Start-Sleep -Milliseconds 200 }
    }
    Assert-Result ($health.instance -eq $instance) 'Test backend unavailable.'
    $list = "$url/api/records?type=backlog"
    Assert-Result ((Invoke-RestMethod "$list&page=1").total -eq 0) 'Expected empty backlog.'
    Invoke-TestSql @'
INSERT INTO profiles(handle,rating,coverage_anchor) VALUES ('local_test',1200,current_date);
INSERT INTO sync_states(profile_id,scope,status,last_success_at,checkpoint)
VALUES (1,'catalog','ready',now(),'{}'), (1,'submissions','ready',now(),jsonb_build_object('complete',true));
INSERT INTO problems(contest_id,problem_index,title,rating,tags)
SELECT 1000+i,'A','Practice '||i,800+i*100,
       CASE WHEN i=1 THEN practice_topics() || ARRAY['trees','untracked'] ELSE ARRAY['dp'] END
FROM generate_series(1,21) i;
INSERT INTO submissions(cf_submission_id,profile_id,problem_id,submitted_at,programming_language,verdict)
SELECT contest_id,1,id,now()-interval '2 days','C++','WRONG_ANSWER' FROM problems;
INSERT INTO submissions(cf_submission_id,profile_id,cf_contest_id,cf_problem_index,submitted_at,programming_language,verdict)
VALUES (2001,1,1002,'A',now(),'C++','TIME_LIMIT_EXCEEDED'),
       (2002,1,1002,'A',now(),'C++','RUNTIME_ERROR'),
       (2003,1,1002,'A',now(),'C++','TESTING'),
       (2004,1,1003,'A',now(),'C++','OK'),
       (2005,1,1003,'A',now(),'C++','WRONG_ANSWER'),
       (2006,1,3000,'B',now(),'C++','WRONG_ANSWER'),
       (2007,1,3001,'B',now(),'C++','SKIPPED'),
       (2008,1,3002,'B',now(),'C++',NULL),
       (2009,1,NULL,NULL,now(),'C++','WRONG_ANSWER');
'@
    $first = Invoke-RestMethod "$list&page=1"
    $last = Invoke-RestMethod "$list&page=2"
    Assert-Result ($first.total -eq 21 -and $first.lastPage -eq 2 -and $first.more -and $first.entries.Count -eq 20) 'First page mismatch.'
    Assert-Result (-not $last.more -and $last.entries.Count -eq 1 -and $last.entries[0].contest -eq 1021) 'Unstable pagination.'
    $top = (Invoke-RestMethod "$list&page=1&sort=attempts").entries[0]
    Assert-Result ($top.contest -eq 1002 -and $top.attempts -eq 3 -and $top.verdict -eq 'RUNTIME_ERROR') 'Attempt grouping or tie-break failed.'
    $judging = Invoke-RestMethod "$list&page=1&status=pending&topic=dp&q=1002a"
    Assert-Result ($judging.total -eq 1 -and $judging.entries[0].pending -eq 1 -and $top.pending -eq 1) 'Pending submission lost or counted as a settled attempt.'
    $settled = Invoke-RestMethod "$list&page=1&status=settled"
    Assert-Result ($settled.total -eq 20 -and 1002 -notin $settled.entries.contest) 'Pending problem in settled list.'
    $unknown = (Invoke-RestMethod "$list&page=2&sort=difficulty").entries[0]
    Assert-Result ($unknown.contest -eq 3000 -and $null -eq $unknown.difficulty) 'Missing catalog entry lost.'
    $report = Invoke-RestMethod "$url/api/analytics"
    Assert-Result ($report.practiceLinks.dp[0].pending -eq 1) 'Pending count differs between analytics and backlog.'
    Assert-Result ($report.total -eq 22 -and $report.solved -eq 1 -and $report.skills.Count -eq 20) 'Problem or topic deduplication failed.'
    foreach ($skill in $report.skills) {
        $tag = $skill.tag
        if ($tag -eq 'dp') { continue }
        $topicPage = Invoke-RestMethod "$list&page=1&topic=$([uri]::EscapeDataString($tag))"
        Assert-Result ($skill.total -eq 1 -and $skill.solved -eq 0 -and $topicPage.total -eq 1 -and
            $report.practiceLinks.$tag[0].contest -eq 1001 -and $topicPage.entries[0].contest -eq 1001) "Topic mismatch for $tag"
    }
    $dp = $report.skills | Where-Object tag -eq 'dp'
    $filtered = Invoke-RestMethod "$list&page=1&topic=dp"
    Assert-Result ($filtered.total -eq 20 -and $filtered.total -eq ($dp.total - $dp.solved)) 'Analytics count mismatch.'
    Assert-Result (($filtered.entries[0..2].contest -join ',') -eq ($report.practiceLinks.dp.contest -join ',')) 'Analytics order mismatch.'
    Assert-Result ((Invoke-RestMethod "$list&page=1&topic=math&q=pRaCtIcE%201").total -eq 1) 'Topic and title search failed.'
    Assert-Result ((Invoke-RestMethod "$list&page=1&q=1003a").total -eq 0) 'Failure after AC reintroduced a solved problem.'
    Invoke-TestSql "UPDATE submissions SET verdict='OK' WHERE cf_submission_id=2003"
    $updated = Invoke-RestMethod "$list&page=1"
    Assert-Result ($updated.total -eq 20 -and -not $updated.more -and 1002 -notin $updated.entries.contest) 'New AC did not clear backlog.'
    $removedPage = Invoke-RestMethod "$list&page=2"
    Assert-Result ((Invoke-RestMethod "$list&page=1&status=pending").total -eq 0) 'AC retained in pending list.'
    Assert-Result ($removedPage.lastPage -eq 1 -and $removedPage.entries.Count -eq 0) 'Removed page did not return the last available page.'
    Write-Output 'Backlog and analytics checks passed.'
    if ($IncludeReview) {
        Invoke-TestSql "UPDATE problems SET tags=ARRAY['dp','math'] WHERE contest_id=1001"
        & "$bin/psql.exe" @connection -f "$PSScriptRoot/review-fixture.sql"
        if ($LASTEXITCODE) { throw 'Review fixture failed.' }
        & node "$PSScriptRoot/test-review.mjs" $url $mockPort $dbPort
        if ($LASTEXITCODE) { throw 'Review checks failed.' }
    }
    if ($PreviewSeconds) {
        Write-Output "Test preview at $url for $PreviewSeconds seconds."
        Start-Sleep -Seconds $PreviewSeconds
    }
} finally {
    $env:PGPASSWORD = $previousPassword
    $env:CF_API_ORIGIN = $previousOrigin
    $env:CF_DEEPSEEK_TEST_PORT = $previousDeepSeekPort
    if ($service -and -not $service.HasExited) { Stop-Process -InputObject $service; $service.WaitForExit() }
    if (Test-Path -LiteralPath "$cluster/postmaster.pid") {
        & "$bin/pg_ctl.exe" -D $cluster -m fast -w stop
        if ($LASTEXITCODE) { throw "Could not stop test database in $temp" }
    }
    if ((Resolve-Path -LiteralPath $temp).Path -eq (Join-Path $build "test-$instance")) {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}
