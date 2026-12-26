param(
  [string]$ProjectDir = (Split-Path -Parent $PSScriptRoot),
  [switch]$DryRun,
  [switch]$Unregister
)

$ErrorActionPreference = 'Stop'
$ProjectDir = (Resolve-Path -LiteralPath $ProjectDir).Path
$node = (Get-Command node -ErrorAction Stop).Source

$tasks = @(
  @{
    Name = 'LearningWidget-DataAudit'
    Script = 'scripts\audit-data.js'
    Arguments = 'scripts\audit-data.js'
    Description = 'Ежедневный аудит каталога курсов и сравнение со снимком'
    Trigger = New-ScheduledTaskTrigger -Daily -At '03:00'
  },
  @{
    Name = 'LearningWidget-LinkCheck'
    Script = 'scripts\check-links.js'
    Arguments = 'scripts\check-links.js'
    Description = 'Еженедельная opt-in проверка ссылок курсов через HTTP HEAD'
    Trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '04:00'
  },
  @{
    Name = 'LearningWidget-StateBackup'
    Script = 'scripts\backup-state.js'
    Arguments = 'scripts\backup-state.js'
    Description = 'Ежедневная резервная копия state.json с ротацией'
    Trigger = New-ScheduledTaskTrigger -Daily -At '03:15'
  },
  @{
    Name = 'LearningWidget-WeeklyDigest'
    Script = 'scripts\digest.js'
    Arguments = 'scripts\digest.js'
    Description = 'Понедельничный дайджест прогресса'
    Trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '09:00'
  }
)

if ($Unregister) {
  foreach ($task in $tasks) {
    if ($DryRun) {
      Write-Host "Будет удалено расписание: $($task.Name)"
    } else {
      Unregister-ScheduledTask -TaskName $task.Name -Confirm:$false -ErrorAction SilentlyContinue
      Write-Host "Удалено расписание: $($task.Name)"
    }
  }
  exit 0
}

foreach ($task in $tasks) {
  $scriptPath = Join-Path $ProjectDir $task.Script
  if (-not (Test-Path -LiteralPath $scriptPath)) {
    throw "Не найден скрипт: $scriptPath"
  }
  $actionArgs = '"' + (Join-Path $ProjectDir $task.Arguments) + '"'
  if ($DryRun) {
    Write-Host "[DryRun] $($task.Name): $node $actionArgs (cwd: $ProjectDir)"
    continue
  }
  $action = New-ScheduledTaskAction -Execute $node -Argument $actionArgs -WorkingDirectory $ProjectDir
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $task.Name -Action $action -Trigger $task.Trigger -Settings $settings -Description $task.Description -Force | Out-Null
  Write-Host "Зарегистрировано: $($task.Name)"
}

Write-Host 'Синхронизация заметок остаётся ручной: node scripts\sync-notes.js --update-readme'

