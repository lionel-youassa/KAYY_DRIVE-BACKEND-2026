param(
  [switch]$Build,
  [switch]$NoPull,
  [switch]$Offline,
  [switch]$Open,
  [switch]$SkipHealthCheck
)

$ErrorActionPreference = 'Stop'
$ComposeFile = 'docker-compose.prod.yml'
$OfflineComposeFile = 'docker-compose.offline.yml'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $Root

function New-HexSecret([int]$ByteCount) {
  $bytes = New-Object byte[] $ByteCount
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  return (-join ($bytes | ForEach-Object { $_.ToString('x2') }))
}

function New-Base64Secret([int]$ByteCount) {
  $bytes = New-Object byte[] $ByteCount
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  return [Convert]::ToBase64String($bytes)
}

$script:EnvLines = $null

function Read-EnvFile {
  if (-not (Test-Path -LiteralPath '.env')) {
    if (-not (Test-Path -LiteralPath '.env.example')) {
      throw "Fichier .env.example introuvable."
    }
    Copy-Item -LiteralPath '.env.example' -Destination '.env'
    Write-Host "Fichier .env cree depuis .env.example."
  }

  $script:EnvLines = @(Get-Content -LiteralPath '.env')
}

function Get-EnvValue([string]$Name) {
  $pattern = '^' + [regex]::Escape($Name) + '='
  $line = $script:EnvLines | Where-Object { $_ -match $pattern } | Select-Object -First 1
  if (-not $line) {
    return ''
  }
  return $line.Substring($Name.Length + 1).Trim()
}

function Set-EnvValue([string]$Name, [string]$Value) {
  $pattern = '^' + [regex]::Escape($Name) + '='
  for ($i = 0; $i -lt $script:EnvLines.Count; $i++) {
    if ($script:EnvLines[$i] -match $pattern) {
      $script:EnvLines[$i] = "$Name=$Value"
      return
    }
  }
  $script:EnvLines += "$Name=$Value"
}

function Save-EnvFile {
  $content = (($script:EnvLines -join "`n") + "`n")
  $encoding = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false
  [System.IO.File]::WriteAllText((Join-Path $Root '.env'), $content, $encoding)
}

function Test-LocalImage([string]$Image) {
  $previousErrorAction = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'SilentlyContinue'
    & docker image inspect $Image *> $null
    return ($LASTEXITCODE -eq 0)
  } finally {
    $ErrorActionPreference = $previousErrorAction
  }
}

function Resolve-ImagePrefix {
  $prefix = Get-EnvValue 'IMAGE_PREFIX'
  if ([string]::IsNullOrWhiteSpace($prefix) -or $prefix -match 'CHANGE_ME|your-github') {
    $prefix = 'ghcr.io/lionel-youassa'
    Set-EnvValue 'IMAGE_PREFIX' $prefix
  }
  return $prefix
}

function Test-InsecureS3Placeholder([string]$Value) {
  return [string]::IsNullOrWhiteSpace($Value) -or $Value -match '^(minioadmin|CHANGE_ME|change_me|your_|remplacez)'
}

function Initialize-S3Credentials {
  $accessKey = Get-EnvValue 'S3_ACCESS_KEY'
  if (Test-InsecureS3Placeholder $accessKey) {
    $legacyAccessKey = Get-EnvValue 'MINIO_ACCESS_KEY'
    if (Test-InsecureS3Placeholder $legacyAccessKey) {
      $accessKey = 'kayydrive-' + (New-HexSecret 8)
    } else {
      $accessKey = $legacyAccessKey
    }
    Set-EnvValue 'S3_ACCESS_KEY' $accessKey
  }

  $secretKey = Get-EnvValue 'S3_SECRET_KEY'
  if (Test-InsecureS3Placeholder $secretKey) {
    $legacySecretKey = Get-EnvValue 'MINIO_SECRET_KEY'
    if (Test-InsecureS3Placeholder $legacySecretKey) {
      $secretKey = New-HexSecret 24
    } else {
      $secretKey = $legacySecretKey
    }
    Set-EnvValue 'S3_SECRET_KEY' $secretKey
  }
}

function Initialize-LocalEnv {
  $original = (($script:EnvLines -join "`n") + "`n")

  if ((Get-EnvValue 'POSTGRES_USER') -match '^your_postgres_user$|^$') {
    Set-EnvValue 'POSTGRES_USER' 'kayydrive_user'
  }

  $password = Get-EnvValue 'POSTGRES_PASSWORD'
  if ([string]::IsNullOrWhiteSpace($password) -or $password -match '^your_postgres_password$') {
    Set-EnvValue 'POSTGRES_PASSWORD' (New-HexSecret 24)
  }

  $database = Get-EnvValue 'POSTGRES_DB'
  if ([string]::IsNullOrWhiteSpace($database) -or $database -match '^your_postgres_db$') {
    Set-EnvValue 'POSTGRES_DB' 'kayydrive_db'
    $database = 'kayydrive_db'
  }

  $databaseUrl = Get-EnvValue 'DATABASE_URL'
  if ([string]::IsNullOrWhiteSpace($databaseUrl) -or $databaseUrl -match 'your_postgres_') {
    $user = Get-EnvValue 'POSTGRES_USER'
    $pass = Get-EnvValue 'POSTGRES_PASSWORD'
    Set-EnvValue 'DATABASE_URL' "postgresql://$user`:$pass@postgres:5432/$database"
  }

  $jwt = Get-EnvValue 'JWT_SECRET'
  if ([string]::IsNullOrWhiteSpace($jwt) -or $jwt -match '^your_jwt_secret_key_change_in_production$|change_in_production') {
    Set-EnvValue 'JWT_SECRET' (New-Base64Secret 48)
  }

  if ([string]::IsNullOrWhiteSpace((Get-EnvValue 'CORS_ORIGINS'))) {
    Set-EnvValue 'CORS_ORIGINS' 'http://localhost:55555'
  }

  if ([string]::IsNullOrWhiteSpace((Get-EnvValue 'IMAGE_TAG'))) {
    Set-EnvValue 'IMAGE_TAG' 'develop'
  }

  if ([string]::IsNullOrWhiteSpace((Get-EnvValue 'ENVIRONMENT'))) {
    Set-EnvValue 'ENVIRONMENT' 'development'
  }

  Initialize-S3Credentials
  Resolve-ImagePrefix | Out-Null

  $updated = (($script:EnvLines -join "`n") + "`n")
  if ($updated -ne $original) {
    Save-EnvFile
    Write-Host "Fichier .env initialise."
  }
}

try {
  if ($Offline -and $Build) {
    throw "Les options -Offline et -Build sont incompatibles : construisez les images lors d'un lancement en ligne."
  }

  & docker info *> $null
  if ($LASTEXITCODE -ne 0) {
    throw "Docker n'est pas demarre. Lancez Docker Desktop puis relancez ce script."
  }

  Read-EnvFile
  Initialize-LocalEnv

  $imagePrefix = Get-EnvValue 'IMAGE_PREFIX'
  $imageTag = Get-EnvValue 'IMAGE_TAG'
  if ([string]::IsNullOrWhiteSpace($imageTag)) {
    $imageTag = 'develop'
  }

  $compose = @('compose', '-f', $ComposeFile)
  if ($Offline) {
    $compose += @('-f', $OfflineComposeFile)
  }
  $compose += @('--env-file', '.env')

  $hasOsrmData = Test-Path -LiteralPath (Join-Path $Root 'osrm-data/cameroon-latest.osrm')
  if ($hasOsrmData) {
    $compose += @('--profile', 'osrm')
    Write-Host "Profil OSRM active."
  } else {
    Write-Host "Donnees OSRM absentes : service de navigation non demarre."
  }

  if ($Offline) {
    $offlineImages = @(
      "$imagePrefix/kayydrive-core-api:$imageTag",
      "$imagePrefix/kayydrive-ia-service:$imageTag",
      'postgis/postgis:15-3.3',
      'redis:7-alpine',
      'minio/minio:latest'
    )
    if ($hasOsrmData) {
      $offlineImages += 'osrm/osrm-backend:latest'
    }
    $missingImages = @()
    foreach ($image in $offlineImages) {
      if (-not (Test-LocalImage $image)) {
        $missingImages += $image
      }
    }
    if ($missingImages.Count -gt 0) {
      throw "Images locales absentes pour le mode hors-ligne : $($missingImages -join ', '). Lancez d'abord .\start.ps1 en ligne (ou -Build avec reseau), puis relancez avec -Offline."
    }
    Write-Host "Mode hors-ligne : aucun telechargement, reseau Docker isole."
  } elseif ($Build) {
    Write-Host "Construction locale des images..."
    & docker build -t "$imagePrefix/kayydrive-core-api:$imageTag" (Join-Path $Root 'core-api')
    if ($LASTEXITCODE -ne 0) {
      throw "Echec de la construction de l'image core-api."
    }
    & docker build -t "$imagePrefix/kayydrive-ia-service:$imageTag" (Join-Path $Root 'ia-service')
    if ($LASTEXITCODE -ne 0) {
      throw "Echec de la construction de l'image ia-service."
    }
  } elseif (-not $NoPull) {
    Write-Host "Telechargement des images $imagePrefix/*:$imageTag..."
    & docker @compose pull
    if ($LASTEXITCODE -ne 0) {
      throw "Impossible de telecharger les images. Verifiez IMAGE_PREFIX, IMAGE_TAG et l'acces aux packages GHCR. Pour construire localement : .\start.ps1 -Build"
    }
  }

  $downCompose = @('compose', '-f', $ComposeFile, '-f', $OfflineComposeFile, '--env-file', '.env')
  if ($hasOsrmData) {
    $downCompose += @('--profile', 'osrm')
  }
  Write-Host "Arret de la pile existante..."
  $downCommand = $downCompose + @('down', '--remove-orphans')
  & docker @downCommand
  if ($LASTEXITCODE -ne 0) {
    throw "Echec de l'arret de la pile existante."
  }

  $upArgs = @('up', '-d', '--remove-orphans')
  if ($Offline -or $NoPull) {
    $upArgs += @('--pull', 'never')
  }
  Write-Host "Demarrage des services..."
  $upCommand = $compose + $upArgs
  & docker @upCommand
  if ($LASTEXITCODE -ne 0) {
    throw "Echec du demarrage Docker Compose."
  }

  $corePort = Get-EnvValue 'CORE_API_PORT'
  if ([string]::IsNullOrWhiteSpace($corePort)) {
    $corePort = '3200'
  }

  if (-not $SkipHealthCheck) {
    Write-Host "Attente de Core API sur http://localhost:$corePort/health..."
    $healthy = $false
    $deadline = (Get-Date).AddMinutes(4)
    while ((Get-Date) -lt $deadline) {
      try {
        $response = Invoke-WebRequest -Uri "http://localhost:$corePort/health" -UseBasicParsing -TimeoutSec 5
        if ($response.StatusCode -eq 200) {
          $healthy = $true
          break
        }
      } catch {
        Start-Sleep -Seconds 3
      }
    }

    if (-not $healthy) {
      & docker @compose logs --tail=100 migrate core-api
      throw "Core API n'est pas sain apres 4 minutes. Consultez les logs ci-dessus."
    }
  }

  $iaPort = Get-EnvValue 'IA_PORT'
  if ([string]::IsNullOrWhiteSpace($iaPort)) {
    $iaPort = '9820'
  }
  $osrmPort = Get-EnvValue 'OSRM_PORT'
  if ([string]::IsNullOrWhiteSpace($osrmPort)) {
    $osrmPort = '5000'
  }
  $minioPort = Get-EnvValue 'MINIO_API_PORT'
  if ([string]::IsNullOrWhiteSpace($minioPort)) {
    $minioPort = '9000'
  }
  $minioConsolePort = Get-EnvValue 'MINIO_CONSOLE_PORT'
  if ([string]::IsNullOrWhiteSpace($minioConsolePort)) {
    $minioConsolePort = '9001'
  }
  $storageUrl = Get-EnvValue 'S3_PUBLIC_BASE_URL'
  if ([string]::IsNullOrWhiteSpace($storageUrl)) {
    $storageUrl = "http://localhost:$minioPort/kayydrive"
  }

  Write-Host ""
  Write-Host "KayyDrive est demarre."
  if ($Offline) {
    Write-Host "Mode hors-ligne : egress bloque, verification e-mail/2FA et chat Gemini desactives."
  }
  Write-Host "Core API : http://localhost:$corePort"
  Write-Host "Swagger  : http://localhost:$corePort/api/docs"
  Write-Host "IA       : http://localhost:$iaPort"
  Write-Host "OSRM     : http://localhost:$osrmPort"
  Write-Host "MinIO    : http://localhost:$minioConsolePort"
  Write-Host "Frontend : flutter run -d chrome --web-port=55555 --dart-define=API_URL=http://localhost:$corePort --dart-define=IA_URL=http://localhost:$iaPort --dart-define=OSRM_URL=http://localhost:$osrmPort --dart-define=STORAGE_URL=$storageUrl"

  if ($Open) {
    Start-Process "http://localhost:$corePort/api/docs"
  }
} catch {
  Write-Host "ERREUR: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
