$ErrorActionPreference = "Stop"

$root = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$requiredFiles = @(
  "index.html",
  "styles.css",
  "styles/base.css",
  "styles/components.css",
  "styles/responsive.css",
  "app.js",
  "src/core/utils.js",
  "src/core/icons.js",
  "src/core/files.js",
  "src/domain/grammar-review.js",
  "data/study-catalog.js",
  "data/japanese-grammar.js",
  "sw.js",
  "manifest.webmanifest",
  "README.md",
  "WORKLOG.md",
  "CHANGELOG.md",
  "package.json",
  ".gitignore",
  "assets/icon-192.png",
  "assets/icon-512.png",
  "assets/icon-maskable-192.png",
  "assets/icon-maskable-512.png",
  "assets/apple-touch-icon.png",
  "assets/knowledge-preview.png",
  "docs/requirements.md",
  "docs/page-flow.md",
  "docs/architecture.md",
  "docs/component-sop.md",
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
$maskableIcons = @($manifest.icons | Where-Object { $_.purpose -match "maskable" })
$regularIcons = @($manifest.icons | Where-Object { $_.purpose -eq "any" })
if ($maskableIcons.Count -lt 2 -or $regularIcons.Count -lt 2) {
  throw "PWA manifest must declare separate regular and maskable icons."
}
if (-not $index.Contains('./manifest.webmanifest')) {
  throw "index.html does not reference the PWA manifest."
}
if (-not $index.Contains('./data/study-catalog.js')) {
  throw "index.html does not load the study catalog."
}
if (-not $index.Contains('<script type="module" src="./app.js">')) {
  throw "index.html does not load app.js as an ES module."
}
if (-not $index.Contains('./data/japanese-grammar.js')) {
  throw "index.html does not load the Japanese grammar catalog."
}

$catalogText = Get-Content -LiteralPath (Join-Path $root "data/study-catalog.js") -Raw
foreach ($marker in @('"dataVersion":  4', '"languagePlan"', '"organic"', '"physical"', '"anatomy"')) {
  if (-not $catalogText.Contains($marker)) {
    throw "Study catalog is missing marker: $marker"
  }
}
if ($catalogText -match '姓名|学号|身份证|联系电话') {
  throw "Study catalog contains a personal identifier field."
}

$serviceWorkerText = Get-Content -LiteralPath (Join-Path $root "sw.js") -Raw
if (
  -not $serviceWorkerText.Contains('study-trace-v0.15.0') -or
  -not $serviceWorkerText.Contains('./data/japanese-grammar.js') -or
  -not $serviceWorkerText.Contains('./assets/icon-maskable-512.png') -or
  -not $serviceWorkerText.Contains('./src/core/utils.js') -or
  -not $serviceWorkerText.Contains('./src/domain/grammar-review.js') -or
  -not $serviceWorkerText.Contains('./styles/components.css')
) {
  throw "Service worker cache does not include the v0.15.0 modules and styles."
}

$pagesWorkflowText = Get-Content -LiteralPath (
  Join-Path $root ".github/workflows/pages.yml"
) -Raw
if (
  -not $pagesWorkflowText.Contains("cp -R src _site/") -or
  -not $pagesWorkflowText.Contains("cp -R styles _site/")
) {
  throw "Pages workflow does not publish module and style directories."
}

Add-Type -AssemblyName System.Drawing
foreach ($iconName in @("icon-192.png", "apple-touch-icon.png")) {
  $iconPath = Join-Path $root "assets/$iconName"
  $icon = [System.Drawing.Bitmap]::new($iconPath)
  try {
    $corner = $icon.GetPixel(0, 0)
    if ($corner.A -lt 250 -or $corner.R -gt 80 -or $corner.G -gt 110 -or $corner.B -gt 90) {
      throw "Launcher icon $iconName does not have the expected opaque green background."
    }
  } finally {
    $icon.Dispose()
  }
}

$grammarText = Get-Content -LiteralPath (Join-Path $root "data/japanese-grammar.js") -Raw
$grammarMatch = [regex]::Match(
  $grammarText,
  '^window\.XUEJI_JAPANESE_GRAMMAR\s*=\s*([\s\S]*);\s*$'
)
if (-not $grammarMatch.Success) {
  throw "Japanese grammar catalog has an invalid wrapper."
}
$grammar = $grammarMatch.Groups[1].Value | ConvertFrom-Json
if (
  $grammar.format -ne "xueji-japanese-grammar-index" -or
  $grammar.totalCount -ne 741 -or
  $grammar.entries.Count -ne 741 -or
  $grammar.readyCount -ne 725 -or
  $grammar.reviewCount -ne 16
) {
  throw "Japanese grammar catalog metadata or counts are invalid."
}
$grammarLevelCounts = @{}
$grammar.entries | Group-Object level | ForEach-Object {
  $grammarLevelCounts[$_.Name] = $_.Count
}
foreach ($expected in @{ N5 = 120; N4 = 130; N3 = 140; N2 = 150; N1 = 201 }.GetEnumerator()) {
  if ($grammarLevelCounts[$expected.Key] -ne $expected.Value) {
    throw "Japanese grammar level $($expected.Key) has an invalid count."
  }
}
if (
  @($grammar.entries | Where-Object {
    -not $_.id -or -not $_.pattern -or -not $_.page -or
    ($_.needsReview -and -not $_.reviewReason)
  }).Count
) {
  throw "Japanese grammar catalog contains incomplete entries."
}
if (@($grammar.entries.id | Select-Object -Unique).Count -ne 741) {
  throw "Japanese grammar catalog contains duplicate IDs."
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
  foreach ($jsRelativePath in @(
    "app.js",
    "src/core/utils.js",
    "src/core/icons.js",
    "src/core/files.js",
    "src/domain/grammar-review.js"
  )) {
    & $node.Source --check (Join-Path $root $jsRelativePath)
    if ($LASTEXITCODE -ne 0) {
      throw "JavaScript syntax check failed: $jsRelativePath"
    }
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
  'data-form="quick-add"',
  'data-form="quick-task-confirm"',
  'data-form="journal-entry-save"',
  'data-form="journal-update-save"',
  'data-form="language-vocabulary"',
  'data-form="language-practice"',
  'data-form="complete-grammar-round"',
  'data-form="grammar-note-save"',
  'data-form="language-reward"',
  'data-form="knowledge-item-note"',
  'data-action="calendar-select-date"',
  'data-action="open-journal-entry"',
  'data-action="export-journal"',
  'data-action="export-journal-json"',
  'data-action="update-grammar"',
  'data-action="grammar-level"',
  'data-action="complete-grammar-round"',
  'data-action="set-grammar-focus"',
  'data-action="open-grammar-note"',
  'data-action="quick-skip-grammar"',
  'data-action="knowledge-item-note"',
  'data-action="toggle-knowledge-item"',
  'data-action="skip-grammar-review"',
  'grammarProgress',
  'grammarCompletions',
  'grammarNotes',
  'grammarQuickSkips',
  'grammarReviews',
  'knowledgeItemState',
  'PLANT_STAGE_NAMES',
  'languageMetrics',
  'languageRewards',
  'XUEJI_JAPANESE_GRAMMAR',
  'xpCategories',
  'xpWeights',
  'scheduledDate'
)) {
  if (-not $scriptText.Contains($marker)) {
    throw "Expected workflow is missing: $marker"
  }
}

Write-Host "PASS: required files and local/private file boundary"
Write-Host "Validation complete."
