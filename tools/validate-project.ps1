$ErrorActionPreference = "Stop"

$root = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$requiredFiles = @(
  "index.html",
  "styles.css",
  "app.js",
  "sw.js",
  "manifest.webmanifest",
  "README.md",
  "WORKLOG.md",
  "CHANGELOG.md",
  ".gitignore",
  "docs/requirements.md",
  "docs/page-flow.md",
  "docs/sop-checklist.md"
)

Write-Host "Validating study-trace at $root"

foreach ($relativePath in $requiredFiles) {
  $path = Join-Path $root $relativePath
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
    throw "Missing required file: $relativePath"
  }
}

$index = Get-Content -LiteralPath (Join-Path $root "index.html") -Raw
foreach ($reference in @("./styles.css", "./app.js", "./index.html")) {
  if ($reference -eq "./index.html") { continue }
  if (-not $index.Contains($reference)) {
    throw "index.html does not reference $reference"
  }
}

$manifest = Get-Content -LiteralPath (Join-Path $root "manifest.webmanifest") -Raw |
  ConvertFrom-Json
if ($manifest.display -ne "standalone" -or -not $manifest.icons) {
  throw "PWA manifest is missing standalone display or icons."
}
if (-not $index.Contains('./manifest.webmanifest')) {
  throw "index.html does not reference the PWA manifest."
}

$forbiddenFiles = Get-ChildItem -LiteralPath $root -Recurse -File |
  Where-Object {
    $_.FullName -notmatch "[\\/]\.git[\\/]" -and
    (
      $_.Extension -in @(".xueji-backup", ".backup", ".pem", ".key", ".p12", ".pfx") -or
      $_.Name -eq ".env" -or
      $_.Name -match "^\.env\."
    )
  }

if ($forbiddenFiles) {
  $names = $forbiddenFiles | ForEach-Object { $_.FullName }
  throw "Forbidden local/private files found:`n$($names -join "`n")"
}

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  & $node.Source --check (Join-Path $root "app.js")
  if ($LASTEXITCODE -ne 0) {
    throw "JavaScript syntax check failed."
  }
  Write-Host "PASS: JavaScript syntax"
} else {
  Write-Warning "Node.js not found; skipped JavaScript syntax check."
}

$scriptText = Get-Content -LiteralPath (Join-Path $root "app.js") -Raw
foreach ($marker in @(
  'data-form="new-task"',
  'data-form="complete-task"',
  'data-form="upload-files"',
  'data-form="planner-settings"',
  'data-action="generate-plan"'
)) {
  if (-not $scriptText.Contains($marker)) {
    throw "Expected workflow is missing: $marker"
  }
}

Write-Host "PASS: required files and local/private file boundary"
Write-Host "Validation complete."
