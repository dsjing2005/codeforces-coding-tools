param([string]$OutputDir)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($OutputDir) { $OutputDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir) }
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
& cmake.exe @configure
if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed.' }
# Let CMake honor CMAKE_BUILD_PARALLEL_LEVEL. The default build has a single
# executable depending on one library, so it needs no extra MSBuild workers.
& cmake.exe --build $output --config Release
if ($LASTEXITCODE -ne 0) { throw "Backend build failed (exit code $LASTEXITCODE)." }
