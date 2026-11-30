# Issue 1218: a Windows OneCore voice (Windows.Media.SpeechSynthesis) behind the
# same line protocol as kokoro-worker.mjs, so bench.py can time it the same way.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File windows-onecore-worker.ps1 -Voice "Microsoft David"
#
# stdin  : {"id":1,"text":"...","out":"C:/path/file.wav"}   one JSON per line
# stdout : {"ready":true,...} once, then {"id":1,"ok":true,"firstAudioMs":..,"totalMs":..,"audioSec":..}
#
# Synthesises to a WAV file and never plays it. firstAudioMs equals totalMs:
# SynthesizeTextToStreamAsync hands back the whole utterance at once.
param([string]$Voice = 'Microsoft David')
$ErrorActionPreference = 'Stop'
$t0 = [Diagnostics.Stopwatch]::StartNew()

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(-1)
  $task.Result
}

$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -eq $Voice } | Select-Object -First 1
if ($v) { $synth.Voice = $v }

function Out-Line($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
Out-Line @{ ready = $true; loadMs = $t0.Elapsed.TotalMilliseconds; voice = $synth.Voice.DisplayName }

while ($null -ne ($line = [Console]::In.ReadLine())) {
  if (-not $line.Trim()) { continue }
  $req = $line | ConvertFrom-Json
  try {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $stream = Await ($synth.SynthesizeTextToStreamAsync($req.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
    $size = [uint32]$stream.Size
    $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
    $null = Await ($reader.LoadAsync($size)) ([uint32])
    $bytes = New-Object byte[] $size
    $reader.ReadBytes($bytes)
    $total = $sw.Elapsed.TotalMilliseconds
    [IO.File]::WriteAllBytes($req.out, $bytes)
    # the stream is a WAV: byte rate at offset 28; data size = file minus a 44+ byte header
    $byteRate = [BitConverter]::ToUInt32($bytes, 28)
    $dataAt = 12
    $audioSec = 0
    while ($dataAt + 8 -le $bytes.Length) {
      $id = [Text.Encoding]::ASCII.GetString($bytes, $dataAt, 4)
      $len = [BitConverter]::ToUInt32($bytes, $dataAt + 4)
      if ($id -eq 'data') { $audioSec = [Math]::Min($len, $bytes.Length - $dataAt - 8) / $byteRate; break }
      $dataAt += 8 + $len + ($len % 2)
    }
    Out-Line @{ id = $req.id; ok = $true; firstAudioMs = $total; totalMs = $total; audioSec = $audioSec }
  } catch {
    Out-Line @{ id = $req.id; ok = $false; error = "$_" }
  }
}
