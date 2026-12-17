$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$metadataType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-MediaResult($operation, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
    if (!$task.Wait(4000)) { throw 'Media timeout' }
    $task.Result
}
$manager = Wait-MediaResult ($managerType::RequestAsync()) $managerType
function Read-Player($provider, $action) {
    $pattern = if ($provider -eq 'apple') { '^AppleInc\.AppleMusicWin_.*!App$|^AppleMusic(\.exe)?$' }
               else { '^SpotifyAB\.SpotifyMusic_.*!Spotify$|^Spotify(\.exe)?$' }
    $session = $manager.GetSessions() | Where-Object { $_.SourceAppUserModelId -match $pattern } | Select-Object -First 1
    if (!$session) { return @{missing=$true} }
    switch ($action) {
        'toggle' { return @{ok=(Wait-MediaResult ($session.TryTogglePlayPauseAsync()) ([bool]))} }
        'next' { return @{ok=(Wait-MediaResult ($session.TrySkipNextAsync()) ([bool]))} }
        'previous' { return @{ok=(Wait-MediaResult ($session.TrySkipPreviousAsync()) ([bool]))} }
    }
    $song = Wait-MediaResult ($session.TryGetMediaPropertiesAsync()) $metadataType
    $info = $session.GetPlaybackInfo()
    $time = $session.GetTimelineProperties()
    $playing = $info.PlaybackStatus.ToString() -eq 'Playing'
    $rate = 1
    $position = $time.Position.TotalMilliseconds
    if ($playing -and $time.LastUpdatedTime.Year -gt 2000) {
        $rate = if ($null -eq $info.PlaybackRate) { 1 } else { $info.PlaybackRate }
        $position += [Math]::Max(0.0, ([DateTimeOffset]::UtcNow - $time.LastUpdatedTime).TotalMilliseconds) * $rate
    }
    return @{title=$song.Title; artist=$song.Artist; album=$song.AlbumTitle; duration=$time.EndTime.TotalMilliseconds; position=$position; playing=$playing; rate=$rate; sampled=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()}
}
while ($null -ne ($line = [Console]::ReadLine())) {
    try { $reply = Read-Player @($line.Split(' '))[0] @($line.Split(' '))[1] }
    catch { $reply = @{error=$_.Exception.Message} }
    [Console]::WriteLine(($reply | ConvertTo-Json -Compress))
}
