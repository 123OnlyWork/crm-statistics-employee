param(
    [Parameter(Mandatory)][uri]$Gateway,
    [string]$Destination = (Join-Path $PSScriptRoot 'built-employee-extension')
)
$ErrorActionPreference = 'Stop'
if (!$Gateway.IsAbsoluteUri -or $Gateway.Scheme -ne 'https' -or $Gateway.AbsolutePath -ne '/' -or
    $Gateway.Query -or $Gateway.Fragment -or $Gateway.UserInfo -or !$Gateway.IsDefaultPort) {
    throw 'Use the root HTTPS URL of the API Gateway.'
}
$key = Read-Host 'Cloud ingestion key (64 hexadecimal characters)' -MaskInput
if ($key -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid ingestion key.' }
if (Test-Path -LiteralPath $Destination) { throw 'Choose a new destination folder.' }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'employee-extension') -Destination $Destination -Recurse
$manifestPath = Join-Path $Destination 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding utf8 | ConvertFrom-Json
$origin = $Gateway.GetLeftPart([System.UriPartial]::Authority)
$manifest.host_permissions += "$origin/*"
$manifest | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $manifestPath -Encoding utf8
$config = @{origin=$origin; key=$key} | ConvertTo-Json -Compress
"const CRM_DEPLOYMENT = Object.freeze($config);" | Set-Content -LiteralPath (Join-Path $Destination 'deployment.js') -Encoding utf8
