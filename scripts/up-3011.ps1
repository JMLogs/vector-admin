param([switch]$Rebuild)
$compose = "docker\docker-compose.3011.yml"
if ($Rebuild) { docker compose -f $compose up -d --build } else { docker compose -f $compose up -d }
Write-Host "UI:  http://localhost:3011"
Write-Host "API: http://localhost:3010"
