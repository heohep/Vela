# Run with Windows PowerShell. The private key stays in the user's Windows key store.
param([switch]$Initialize, [string]$Archive)
$ErrorActionPreference = 'Stop'
$keyFile = Join-Path $PSScriptRoot '..\source\UpdateKey.xml'
$params = [Security.Cryptography.CspParameters]::new(24)
$params.KeyContainerName = 'Vela.heohep.Release.1'
if ($Initialize) {
    if (Test-Path -LiteralPath $keyFile) { throw 'Public key already exists' }
    $params.Flags = [Security.Cryptography.CspProviderFlags]::UseNonExportableKey
} else {
    $params.Flags = [Security.Cryptography.CspProviderFlags]::UseExistingKey
}
$key = [Security.Cryptography.RSACryptoServiceProvider]::new(3072,$params)
try {
    $pub = $key.ToXmlString($false)
    if ($Initialize) {
        [IO.File]::WriteAllText($keyFile,$pub,[Text.Encoding]::ASCII)
        return
    }
    if ($pub -cne [IO.File]::ReadAllText($keyFile).Trim()) { throw 'Wrong signing key' }
    $file = Get-Item -LiteralPath $Archive
    if ($file.Name -cnotmatch '^Vela-(\d+\.\d+\.\d+)-x64\.zip$') { throw 'Unexpected filename' }
    $version = $Matches[1]
    $source = Get-Content -Raw -Encoding UTF8 (Join-Path $PSScriptRoot '..\source\Vela.cs')
    if (!$source.Contains('AssemblyVersion("' + $version + '.0")')) { throw 'Wrong version' }
    $stream = $file.OpenRead()
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $hash = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $sha.Dispose() }
    $data = "Vela-x64 $version $($file.Length) $hash"
    $signature = $key.SignData([Text.Encoding]::ASCII.GetBytes($data), 'SHA256')
    $out = Join-Path $file.DirectoryName 'Vela-update.txt'
    [IO.File]::WriteAllText($out,$data + [char]10 + [Convert]::ToBase64String($signature),[Text.Encoding]::ASCII)
    Write-Output $out
} finally { $key.Dispose() }
