<#
.SYNOPSIS
  Copies the data files named in the share's config.toml onto this server and
  writes a server copy of config.toml whose paths work inside the Linux
  container. Used by .github/workflows/deploy-prod.yml.

.DESCRIPTION
  config.toml on the share is the source of truth and is never modified. Each
  [files] path in it may be either:
    - relative to the share folder:   active = "November_data\Active_nov26.csv"
    - a full path into the share:      active = "\\10.225.190.32\Shared Data\Customer_Retention\November_data\Active_nov26.csv"
  Back- or forward slashes both work. Spelling must match the real file and
  folder names exactly (including upper/lower case) - the app runs on Linux.

  For every named file this script:
    1. checks it exists on the share (exact case) - any problem stops the
       deploy before anything on this server changes;
    2. copies it to <LocalDir>\files\<same sub-path> (unchanged files are
       skipped), and removes files no longer named, so old cycles don't pile up;
    3. writes <LocalDir>\config.toml - the share's file with each [files] path
       replaced by where the container sees it: /app/Data_files/<sub-path>
       (docker-compose mounts <LocalDir>\files there).

  Nothing else on the share (.env, certs\, zips, older months) is copied.
  Share credentials come from NETWORK_USER / NETWORK_PASSWORD (GitHub
  secrets); without them the runner's own Windows account is tried. If the
  share can't be reached, the copy already on this server is used.
#>
param(
    [Parameter(Mandatory)] [string] $ShareRoot,    # e.g. \\10.225.190.32\Shared Data
    [Parameter(Mandatory)] [string] $ShareSubdir,  # e.g. Customer_Retention
    [Parameter(Mandatory)] [string] $LocalDir,     # e.g. C:\Applications\data\customer-retention
    [string] $DataDirName   = 'files',             # folder under LocalDir holding the copies (= DATA_DIR)
    [string] $ContainerData = '/app/Data_files'    # where docker-compose mounts that folder
)

$ErrorActionPreference = 'Stop'
$src      = Join-Path $ShareRoot $ShareSubdir
$dataDir  = Join-Path $LocalDir $DataDirName
$localCfg = Join-Path $LocalDir 'config.toml'
New-Item -ItemType Directory -Force $dataDir | Out-Null

$entryRx = '^(\s*([\w-]+)\s*=\s*)(["''])(.*?)\3(.*)$'

function Get-FilesEntries([string[]] $lines) {
    # Every non-empty string value in the [files] section, with its line number.
    $inFiles = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match '^\s*\[([^\]]+)\]') { $inFiles = ($matches[1].Trim() -eq 'files'); continue }
        if ($inFiles -and $lines[$i] -match $entryRx -and $matches[4]) {
            $v = $matches[4]
            if ($matches[3] -eq '"') { $v = $v -replace '\\\\', '\' }   # TOML "..." escapes \ as \\
            [pscustomobject]@{ Line = $i; Key = $matches[2]; Value = $v }
        }
    }
}

function Test-ExactCasePath([string] $root, [string[]] $segments) {
    # Windows ignores case, Linux doesn't: require an exact-case match on every
    # segment so a file found here is also found inside the container.
    $dir = $root
    foreach ($seg in $segments) {
        $hit = Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue |
               Where-Object { $_.Name -ceq $seg } | Select-Object -First 1
        if (-not $hit) {
            $near = Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue |
                    Where-Object { $_.Name -eq $seg } | Select-Object -First 1
            if ($near) { return "wrong upper/lower case - the real name is '$($near.Name)'" }
            return 'not found'
        }
        $dir = $hit.FullName
    }
    return $null
}

function Get-ShareRelative([string] $value) {
    # Path inside the share folder as segments, or an error string.
    $p = $value.Trim() -replace '/', '\'
    $root = $src.TrimEnd('\') + '\'
    if ($p.StartsWith('\\') -or $p -match '^[A-Za-z]:\\') {
        if (-not $p.ToLowerInvariant().StartsWith($root.ToLowerInvariant())) {
            return "points outside $src - only files in that share folder can be deployed"
        }
        $p = $p.Substring($root.Length)
    }
    $segs = @($p.Split('\') | Where-Object { $_ -and $_ -ne '.' })
    if (-not $segs -or ($segs -contains '..')) { return "is not a usable path" }
    return , $segs
}

# ── 1. Sync from the share ───────────────────────────────────────────────────
$connected = $false
try {
    if ($env:NETWORK_USER -and $env:NETWORK_PASSWORD) {
        cmd.exe /c "net use `"$ShareRoot`" /delete /y >nul 2>&1" | Out-Null
        # Output discarded so the password can never end up in the job log.
        cmd.exe /c "net use `"$ShareRoot`" /user:$($env:NETWORK_USER) `"$($env:NETWORK_PASSWORD)`" >nul 2>&1"
        if ($LASTEXITCODE -eq 0) {
            $connected = $true
            Write-Host "Connected to $ShareRoot as $($env:NETWORK_USER)."
        } else {
            Write-Host "::warning::net use to $ShareRoot failed (exit $LASTEXITCODE). Trying with the runner's own account."
        }
    } else {
        Write-Host "::warning::NETWORK_USER / NETWORK_PASSWORD not set. Trying the share with the runner's own account."
    }

    $shareCfg = Join-Path $src 'config.toml'
    if (-not (Test-Path -LiteralPath $shareCfg)) {
        Write-Host "::warning::$shareCfg is not reachable. Using the copy already on this server."
    } else {
        $lines = [string[]](Get-Content -LiteralPath $shareCfg)
        $problems = @()
        $copies = @()
        foreach ($e in @(Get-FilesEntries $lines)) {
            $segs = Get-ShareRelative $e.Value
            if ($segs -is [string]) { $problems += "[files] $($e.Key) = '$($e.Value)' $segs."; continue }
            $miss = Test-ExactCasePath $src $segs
            $from = Join-Path $src ($segs -join '\')
            if (-not $miss -and -not (Test-Path -LiteralPath $from -PathType Leaf)) { $miss = 'is a folder, not a file' }
            if ($miss) { $problems += "[files] $($e.Key) = '$($e.Value)': $miss (looked for $from)."; continue }
            $copies += [pscustomobject]@{ Entry = $e; Rel = ($segs -join '\'); From = $from;
                                          Container = "$ContainerData/" + ($segs -join '/') }
        }
        if ($problems) {
            $problems | ForEach-Object { Write-Host "::error::$_" }
            throw "config.toml on the share has $($problems.Count) problem(s) - fix them on the share and re-run. Nothing on this server was changed."
        }

        Write-Host "Copying $($copies.Count) file(s) named in config.toml from $src ..."
        foreach ($c in $copies) {
            $destDir = Split-Path (Join-Path $dataDir $c.Rel) -Parent
            New-Item -ItemType Directory -Force $destDir | Out-Null
            # robocopy skips files whose size/timestamp haven't changed.
            robocopy (Split-Path $c.From -Parent) $destDir (Split-Path $c.From -Leaf) /FFT /Z /R:2 /W:5 /NP /NJH /NJS /NDL | Out-Null
            if ($LASTEXITCODE -ge 8) { throw "robocopy failed (exit $LASTEXITCODE) copying $($c.From)." }
            Write-Host "  [$($c.Entry.Key)] $($c.Rel)"
        }
        $global:LASTEXITCODE = 0

        # Remove files no longer named (previous cycles), then empty folders.
        $keep = @{}
        foreach ($c in $copies) { $keep[(Join-Path $dataDir $c.Rel).ToLowerInvariant()] = $true }
        Get-ChildItem -LiteralPath $dataDir -File -Recurse | Where-Object { -not $keep[$_.FullName.ToLowerInvariant()] } | ForEach-Object {
            Write-Host "  removing old file: $($_.FullName.Substring($dataDir.Length + 1))"
            Remove-Item -LiteralPath $_.FullName -Force
        }
        Get-ChildItem -LiteralPath $dataDir -Directory -Recurse | Sort-Object { $_.FullName.Length } -Descending |
            Where-Object { -not (Get-ChildItem -LiteralPath $_.FullName -Force) } | Remove-Item -Force

        # Server copy of config.toml: same file, each [files] path swapped for
        # its container path. Written last, so it never names a missing file.
        foreach ($c in $copies) {
            $lines[$c.Entry.Line] = [regex]::Replace($lines[$c.Entry.Line], $entryRx,
                { param($m) $m.Groups[1].Value + '"' + $c.Container + '"' + $m.Groups[5].Value })
        }
        [IO.File]::WriteAllLines($localCfg, $lines, (New-Object Text.UTF8Encoding($false)))
        Write-Host "Wrote $localCfg with container paths."
    }
} finally {
    if ($connected) { cmd.exe /c "net use `"$ShareRoot`" /delete /y >nul 2>&1" | Out-Null }
}

# ── 2. Check the server copy against what is on disk ─────────────────────────
if (-not (Test-Path -LiteralPath $localCfg)) {
    throw "No config.toml on this server yet, and none could be read from $src."
}
$problems = @()
$checked = @()
foreach ($e in @(Get-FilesEntries ([string[]](Get-Content -LiteralPath $localCfg)))) {
    if (-not $e.Value.StartsWith("$ContainerData/")) {
        $problems += "[files] $($e.Key) = '$($e.Value)' is not a container path ($ContainerData/...)."; continue
    }
    $miss = Test-ExactCasePath $dataDir $e.Value.Substring($ContainerData.Length + 1).Split('/')
    if ($miss) { $problems += "[files] $($e.Key): $($e.Value) - $miss on this server."; continue }
    $checked += $e.Key
}
if ($problems) {
    $problems | ForEach-Object { Write-Host "::error::$_" }
    throw "The server's config.toml has $($problems.Count) problem(s)."
}
Write-Host "config.toml OK: $($checked.Count) file path(s) resolve ($($checked -join ', '))."

# ── 3. Record what was deployed ──────────────────────────────────────────────
if ($env:GITHUB_STEP_SUMMARY) {
    $rows = @('### Data files on this server', '', '| File | Size | Last modified |', '|---|---:|---|')
    Get-ChildItem -LiteralPath $dataDir -File -Recurse | Sort-Object FullName | ForEach-Object {
        $rel = $_.FullName.Substring($dataDir.Length + 1)
        $rows += '| {0} | {1:N1} MB | {2:yyyy-MM-dd HH:mm} |' -f $rel, ($_.Length / 1MB), $_.LastWriteTime
    }
    $rows += ''
    $rows | Out-File -FilePath $env:GITHUB_STEP_SUMMARY -Encoding utf8 -Append
}
