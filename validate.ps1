param([Parameter(Mandatory = $true)][string]$Major)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
node build.mjs $Major
if ($LASTEXITCODE) { throw "Angular $Major AOT failed with exit $LASTEXITCODE" }
node "out/$Major/probe.js"
if ($LASTEXITCODE) { throw "Angular $Major Node witness failed with exit $LASTEXITCODE" }
