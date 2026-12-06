param(
  [int]$Port = 4173,
  [switch]$NoBrowser,
  [string]$Root = ""
)

$ErrorActionPreference = "Stop"
$root = if ([string]::IsNullOrWhiteSpace($Root)) {
  [System.IO.Path]::GetFullPath($PSScriptRoot)
} else {
  [System.IO.Path]::GetFullPath($Root)
}
$prefix = "http://127.0.0.1:$Port/"
$listener = [System.Net.Sockets.TcpListener]::new(
  [System.Net.IPAddress]::Loopback,
  $Port
)

$contentTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "text/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".webmanifest" = "application/manifest+json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
}

try {
  $listener.Start()
} catch {
  Write-Error "无法启动本地服务器。端口 $Port 可能已被占用：$($_.Exception.Message)"
  exit 1
}

Write-Host ""
Write-Host "学迹本地服务器已启动：" -ForegroundColor Green
Write-Host $prefix -ForegroundColor Cyan
Write-Host "按 Ctrl+C 停止。"
Write-Host ""

if (-not $NoBrowser) {
  Start-Process $prefix
}

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $reader = [System.IO.StreamReader]::new(
        $stream,
        [System.Text.Encoding]::ASCII,
        $false,
        1024,
        $true
      )

      $requestLine = $reader.ReadLine()
      if ([string]::IsNullOrWhiteSpace($requestLine)) {
        $client.Close()
        continue
      }

      while ($true) {
        $headerLine = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($headerLine)) { break }
      }

      $parts = $requestLine.Split(" ")
      $method = $parts[0]
      $rawPath = ($parts[1] -split "\?")[0]
      $requestPath = [System.Uri]::UnescapeDataString($rawPath.TrimStart("/"))
      if ([string]::IsNullOrWhiteSpace($requestPath)) {
        $requestPath = "index.html"
      } elseif ($requestPath.EndsWith("/")) {
        $requestPath = Join-Path $requestPath "index.html"
      }

      $candidate = [System.IO.Path]::GetFullPath((Join-Path $root $requestPath))
      if (-not $candidate.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
        $body = [System.Text.Encoding]::UTF8.GetBytes("Forbidden")
        $header = "HTTP/1.1 403 Forbidden`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
        $stream.Write([System.Text.Encoding]::ASCII.GetBytes($header), 0, $header.Length)
        $stream.Write($body, 0, $body.Length)
        $client.Close()
        continue
      }

      if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        $body = [System.Text.Encoding]::UTF8.GetBytes("Not found")
        $header = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
        $stream.Write([System.Text.Encoding]::ASCII.GetBytes($header), 0, $header.Length)
        $stream.Write($body, 0, $body.Length)
        $client.Close()
        continue
      }

      $extension = [System.IO.Path]::GetExtension($candidate).ToLowerInvariant()
      $contentType = $contentTypes[$extension]
      if (-not $contentType) {
        $contentType = "application/octet-stream"
      }
      $bytes = [System.IO.File]::ReadAllBytes($candidate)
      $header = "HTTP/1.1 200 OK`r`nContent-Type: $contentType`r`nContent-Length: $($bytes.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
      $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
      $stream.Write($headerBytes, 0, $headerBytes.Length)
      if ($method -ne "HEAD") {
        $stream.Write($bytes, 0, $bytes.Length)
      }
      $client.Close()
    } catch {
      Start-Sleep -Milliseconds 25
    } finally {
      try { $client.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
}
