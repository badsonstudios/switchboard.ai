# Issue 1218: which Windows voices exist on this machine, and through which API.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File windows-voices.ps1
#
# Read-only. Lists, never speaks. Four places a Windows voice can live:
#   1. SAPI 5 desktop voices      HKLM\SOFTWARE\Microsoft\Speech\Voices\Tokens
#      (what System.Speech and classic SAPI ISpVoice enumerate)
#   2. OneCore voices             HKLM\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens
#      (what Windows.Media.SpeechSynthesis / WinRT enumerates)
#   3. Natural voices (Narrator)  installed as MSIX packages, MicrosoftWindows.Voice.*
#   4. Per-user SAPI tokens       HKCU\SOFTWARE\Microsoft\Speech\Voices\Tokens
$ErrorActionPreference = 'Continue'

function Show-Tokens($path) {
  if (Test-Path $path) {
    Get-ChildItem $path | ForEach-Object {
      $name = (Get-ItemProperty $_.PSPath).'(default)'
      '  {0}  [{1}]' -f $name, $_.PSChildName
    }
  } else {
    '  (key not present)'
  }
}

'== 1. SAPI 5 desktop tokens (HKLM\SOFTWARE\Microsoft\Speech\Voices\Tokens)'
Show-Tokens 'HKLM:\SOFTWARE\Microsoft\Speech\Voices\Tokens'
'== 1b. SAPI 5 desktop tokens, 32-bit view (WOW6432Node)'
Show-Tokens 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Speech\Voices\Tokens'
'== 4. Per-user SAPI tokens (HKCU)'
Show-Tokens 'HKCU:\SOFTWARE\Microsoft\Speech\Voices\Tokens'
'== 2. OneCore tokens (HKLM\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens)'
Show-Tokens 'HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens'

'== System.Speech (SAPI 5) enumeration'
try {
  Add-Type -AssemblyName System.Speech
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.GetInstalledVoices() | ForEach-Object {
    $i = $_.VoiceInfo
    '  {0} | {1} | {2} | enabled={3}' -f $i.Name, $i.Culture, $i.Gender, $_.Enabled
  }
  $s.Dispose()
} catch { "  System.Speech failed: $_" }

'== Windows.Media.SpeechSynthesis (WinRT / OneCore) enumeration'
try {
  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
  [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | ForEach-Object {
    '  {0} | {1} | {2} | id={3}' -f $_.DisplayName, $_.Language, $_.Gender, $_.Id
  }
  '  default: ' + [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::DefaultVoice.DisplayName
} catch { "  WinRT enumeration failed: $_" }

'== 3. Natural voice packages (MicrosoftWindows.Voice.*, MicrosoftWindows.Speech.*)'
try {
  $pk = Get-AppxPackage | Where-Object { $_.Name -like 'MicrosoftWindows.Voice*' -or $_.Name -like 'MicrosoftWindows.Speech*' -or $_.Name -like '*NaturalVoice*' }
  if ($pk) { $pk | ForEach-Object { '  {0}  {1}' -f $_.Name, $_.Version } } else { '  (none installed for this user)' }
} catch { "  Get-AppxPackage failed: $_" }

'== OS'
$os = Get-CimInstance Win32_OperatingSystem
'  {0} build {1}' -f $os.Caption, $os.BuildNumber
