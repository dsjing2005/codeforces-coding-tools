param([string]$OutputDir, [switch]$Solver8192, [switch]$SolverTrace, [switch]$SolverCompact, [switch]$SolverThinking, [switch]$ThinkingProbe)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($ThinkingProbe -and !$SolverThinking) { throw 'Use -ThinkingProbe only with -SolverThinking.' }
if ($OutputDir) { $OutputDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir) }
if ($Solver8192 -and ($SolverTrace -or $SolverCompact)) { throw 'Use one experiment per build.' }
if (($Solver8192 -or $SolverTrace -or $SolverCompact -or $SolverThinking) -and (!$OutputDir -or [IO.Path]::GetFullPath($OutputDir).TrimEnd('\') -eq (Join-Path $root 'build'))) {
    throw 'The Solver experiment requires a separate -OutputDir.'
}
$toolsPath = Join-Path $root 'tools'
$vcpkgToolchain = Join-Path $toolsPath 'vcpkg/scripts/buildsystems/vcpkg.cmake'
$packages = Join-Path $toolsPath 'vcpkg_installed'
$frontend = Join-Path $root 'frontend'
$output = if ($OutputDir) { Join-Path $OutputDir 'backend' } else { Join-Path $root 'build/backend' }
$frontendArgs = @('run', 'build')
if ($OutputDir) { $frontendArgs += @('--', '--outDir', (Join-Path $OutputDir 'frontend')) }
if (-not (Test-Path -LiteralPath $vcpkgToolchain) -or
    -not (Test-Path -LiteralPath (Join-Path $packages 'x64-windows/share/drogon'))) {
    throw 'The local vcpkg installation with Drogon PostgreSQL support is missing from tools/.'
}

$env:npm_config_cache = Join-Path $toolsPath 'npm-cache'
Push-Location -LiteralPath $frontend
try {
    if (-not (Test-Path -LiteralPath 'node_modules/.bin/vite.cmd')) {
        & npm.cmd ci --prefer-offline --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
    }
    & npm.cmd @frontendArgs
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
} finally {
    Pop-Location
}

$tempParent = if ($OutputDir) { $OutputDir } else { Join-Path $root 'build' }
$buildTemp = (New-Item -ItemType Directory -Path (Join-Path $tempParent 'compiler-temp') -Force).FullName
$env:TEMP = $buildTemp
$env:TMP = $buildTemp
$configure = @(
    '-S', $root, '-B', $output, '-G', 'Visual Studio 17 2022', '-A', 'x64',
    "-DCMAKE_TOOLCHAIN_FILE=$vcpkgToolchain", "-DVCPKG_INSTALLED_DIR=$packages",
    '-DVCPKG_MANIFEST_MODE=OFF', '-DVCPKG_TARGET_TRIPLET=x64-windows'
)
$configure += "-DCF_SOLVER_8192:BOOL=$($Solver8192.IsPresent)"
$configure += "-DCF_SOLVER_TRACE:BOOL=$($SolverTrace.IsPresent)"
$configure += "-DCF_SOLVER_COMPACT:BOOL=$($SolverCompact.IsPresent)"
$configure += "-DCF_SOLVER_THINKING:BOOL=$($SolverThinking.IsPresent)"
$configure += "-DCF_THINKING_PROBE:BOOL=$($ThinkingProbe.IsPresent)"
& cmake.exe @configure
if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed.' }
& cmake.exe --build $output --config Release --parallel
if ($LASTEXITCODE -ne 0) { throw 'Backend build failed.' }
