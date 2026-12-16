# Ícono en la bandeja del sistema (System Tray) con popup emergente en vivo (7 fuentes)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing, PresentationFramework, PresentationCore, WindowsBase

$ApiUrl      = "http://127.0.0.1:7420/api/widgets"
$DashUrl     = "http://127.0.0.1:7420"
$FloatScript = Join-Path $PSScriptRoot "floating-widget.ps1"
$StartupSc   = Join-Path $PSScriptRoot "install-startup.ps1"

function New-TrayIcon([int]$MaxPct) {
  $bmp = New-Object System.Drawing.Bitmap 32, 32
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $bg = [System.Drawing.Color]::FromArgb(255, 18, 21, 29)
  $bBrush = New-Object System.Drawing.SolidBrush $bg
  $g.FillEllipse($bBrush, 1, 1, 30, 30)

  $ringColor = if ($MaxPct -ge 90) { [System.Drawing.Color]::FromArgb(255, 255, 93, 108) }
               elseif ($MaxPct -ge 70) { [System.Drawing.Color]::FromArgb(255, 245, 184, 74) }
               else { [System.Drawing.Color]::FromArgb(255, 16, 163, 127) }
  $penBg = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 35, 40, 55), 3.5)
  $penFg = New-Object System.Drawing.Pen ($ringColor, 3.5)
  $g.DrawArc($penBg, 4, 4, 24, 24, 0, 360)
  $sweep = [Math]::Max(12, [int](360 * ([Math]::Min(100, $MaxPct) / 100.0)))
  $g.DrawArc($penFg, 4, 4, 24, 24, -90, $sweep)

  $font = New-Object System.Drawing.Font ("Segoe UI", 8.5, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
  $sf = New-Object System.Drawing.StringFormat
  $sf.Alignment = [System.Drawing.StringAlignment]::Center
  $sf.LineAlignment = [System.Drawing.StringAlignment]::Center
  $tBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 231, 233, 238))
  $g.DrawString("AI", $font, $tBrush, [System.Drawing.RectangleF]::new(0, 0, 32, 32), $sf)
  $g.Dispose()
  return [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
}

[xml]$popupXaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Width="355" SizeToContent="Height" WindowStyle="None" AllowsTransparency="True"
        Background="Transparent" Topmost="True" ShowInTaskbar="False" ResizeMode="NoResize">
  <Border CornerRadius="14" Background="#F712151D" BorderBrush="#2A3042" BorderThickness="1" Padding="14,11" Margin="6">
    <Border.Effect>
      <DropShadowEffect BlurRadius="16" ShadowDepth="3" Opacity="0.55" Color="#000000"/>
    </Border.Effect>
    <StackPanel>
      <DockPanel Margin="0,0,0,8">
        <TextBlock Text="AI Usage · 7 fuentes en vivo" Foreground="#E7E9EE" FontWeight="SemiBold" FontSize="12.5"/>
        <TextBlock x:Name="PopupTotals" Text="..." Foreground="#8A91A3" FontSize="10.5" HorizontalAlignment="Right" VerticalAlignment="Center"/>
      </DockPanel>
      <ItemsControl x:Name="PopupRows">
        <ItemsControl.ItemTemplate>
          <DataTemplate>
            <Border Background="#171B25" CornerRadius="8" Padding="9,6" Margin="0,0,0,5">
              <StackPanel>
                <DockPanel>
                  <StackPanel Orientation="Horizontal">
                    <Ellipse Width="7" Height="7" Fill="{Binding DotBrush}" Margin="0,0,6,0" VerticalAlignment="Center"/>
                    <TextBlock Text="{Binding Name}" Foreground="#E7E9EE" FontWeight="SemiBold" FontSize="11"/>
                  </StackPanel>
                  <TextBlock Text="{Binding PctLabel}" Foreground="#E7E9EE" FontWeight="SemiBold" FontSize="10.5" HorizontalAlignment="Right"/>
                </DockPanel>
                <Grid Height="4.5" Margin="0,3.5,0,3.5">
                  <Border Background="#0B0D12" CornerRadius="2"/>
                  <Border CornerRadius="2" HorizontalAlignment="Left" Width="{Binding BarWidth}" Background="{Binding BarBrush}"/>
                </Grid>
                <DockPanel>
                  <TextBlock Text="{Binding Sub}" Foreground="#8A91A3" FontSize="9.5"/>
                  <TextBlock Text="{Binding RightMeta}" Foreground="#8A91A3" FontSize="9.5" HorizontalAlignment="Right"/>
                </DockPanel>
              </StackPanel>
            </Border>
          </DataTemplate>
        </ItemsControl.ItemTemplate>
      </ItemsControl>
      <UniformGrid Rows="1" Columns="2" Margin="0,4,0,0">
        <Button x:Name="BtnOpenDash" Content="Abrir Dashboard" Margin="0,0,4,0" Padding="6,5" Background="#232837" Foreground="#E7E9EE" BorderThickness="0" Cursor="Hand"/>
        <Button x:Name="BtnOpenFloat" Content="Widget Flotante" Margin="4,0,0,0" Padding="6,5" Background="#232837" Foreground="#E7E9EE" BorderThickness="0" Cursor="Hand"/>
      </UniformGrid>
    </StackPanel>
  </Border>
</Window>
"@

$popup = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $popupXaml))
$popupTotals = $popup.FindName("PopupTotals")
$popupRows   = $popup.FindName("PopupRows")
$popup.FindName("BtnOpenDash").Add_Click({ Start-Process $DashUrl; $popup.Hide() })
$popup.FindName("BtnOpenFloat").Add_Click({
  Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$FloatScript`""
  $popup.Hide()
})
$popup.Add_Deactivated({ $popup.Hide() })

$brushConv = New-Object System.Windows.Media.BrushConverter
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = New-TrayIcon 30
$notify.Text = "AI Usage Widgets · 7 fuentes en vivo"
$notify.Visible = $true

$ctx = New-Object System.Windows.Forms.ContextMenuStrip
$ctx.Items.Add("Mostrar resumen (7 fuentes)", $null, { Show-Popup }) | Out-Null
$ctx.Items.Add("Abrir Dashboard Web", $null, { Start-Process $DashUrl }) | Out-Null
$ctx.Items.Add("Lanzar Widget Flotante", $null, {
  Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$FloatScript`""
}) | Out-Null
$ctx.Items.Add("Instalar inicio automático con Windows", $null, {
  if (Test-Path $StartupSc) {
    Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$StartupSc`""
  }
}) | Out-Null
$ctx.Items.Add("-") | Out-Null
$ctx.Items.Add("Salir de la bandeja", $null, {
  $notify.Visible = $false
  $popup.Close()
  [System.Windows.Forms.Application]::Exit()
}) | Out-Null
$notify.ContextMenuStrip = $ctx

function Refresh-TrayData {
  try {
    $snap = Invoke-RestMethod -Uri $ApiUrl -TimeoutSec 2
    $popupTotals.Text = "Hoy $($snap.totalToday) · 1h $($snap.totalHour)"
    $maxPct = 0
    $byId = @{}
    $items = foreach ($it in $snap.items) {
      $byId[$it.id] = $it
      $pct = [Math]::Max(0, [Math]::Min(100, [double]$it.pct))
      if ($it.id -notin @('cursor', 'grokbot') -and $pct -gt $maxPct) { $maxPct = [int]$pct }
      $color = if ($pct -ge 90) { "#FF5D6C" } elseif ($pct -ge 70) { "#F5B84A" } else { $it.color }
      $rightText = if ($it.id -eq 'claude_app') { $it.todayTokens } else { "Hoy $($it.todayTokens)" }
      [PSCustomObject]@{
        Name      = [string]$it.name
        PctLabel  = [string]$it.pctLabel
        Sub       = [string]$it.sub
        RightMeta = [string]$rightText
        BarWidth  = [double][Math]::Max(6, [int](295 * ($pct / 100.0)))
        BarBrush  = [string]$color
        DotBrush  = [string]$it.color
      }
    }
    $popupRows.ItemsSource = $items
    $notify.Icon = New-TrayIcon $maxPct
    $tip = "Hoy: $($snap.totalToday) tok`nCodex $($byId['codex'].pct)% | Claude $($byId['claude_app'].pct)% | Agy $($byId['antigravity'].pct)%"
    $notify.Text = $tip.Substring(0, [Math]::Min(63, $tip.Length))
  } catch {
    $notify.Text = "AI Usage: reconectando..."
  }
}

function Show-Popup {
  Refresh-TrayData
  $wa = [System.Windows.SystemParameters]::WorkArea
  $popup.Show()
  $popup.UpdateLayout()
  $popup.Left = $wa.Right - $popup.ActualWidth - 12
  $popup.Top = $wa.Bottom - $popup.ActualHeight - 12
  $popup.Activate()
}

$notify.Add_MouseClick({
  if ($_.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    if ($popup.IsVisible) { $popup.Hide() } else { Show-Popup }
  }
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.Add_Tick({ Refresh-TrayData })
$timer.Start()

Refresh-TrayData
[System.Windows.Forms.Application]::Run()
