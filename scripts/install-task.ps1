# Registers the PoeMarket collector in Windows Task Scheduler.
# Runs at Windows startup (no login needed), with no console window, never times out,
# and is relaunched within 5 minutes if the process dies. Needs an elevated (admin) PowerShell.
$ErrorActionPreference = 'Stop'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host 'Pedindo permissao de administrador...'
  Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`""
  exit
}

$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
$name = 'PoeMarket Collector'

$action = New-ScheduledTaskAction -Execute $node -Argument 'src\collector.js loop' -WorkingDirectory $root
# Restart-on-failure only covers launch failures, not a process that dies later. The
# repeating trigger relaunches it within 5 min; IgnoreNew makes it a no-op while it runs.
$trigger = @(
  (New-ScheduledTaskTrigger -AtStartup),
  (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5))
)
# S4U: runs as this user without a window and without storing a password.
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U
$settings = New-ScheduledTaskSettingsSet `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 9999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $name
Write-Host "Tarefa '$name' registrada e iniciada. Log: $root\logs\collector.log"
Start-Sleep -Seconds 3
