# Widget de escritorio flotante siempre visible (WPF nativo, 7 fuentes + modo compacto)
param([string]$Screenshot = "")
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase

$ApiUrl  = "http://127.0.0.1:7420/api/widgets"
$DashUrl = "http://127.0.0.1:7420"
$PosFile = Join-Path (Split-Path $PSScriptRoot -Parent) "data\widget-pos.json"

[xml]$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="AI Usage Widget" Width="345" SizeToContent="Height"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        Topmost="True" ShowInTaskbar="False" ResizeMode="NoResize">
  <Border CornerRadius="15" Background="#F012151D" BorderBrush="#262C3D" BorderThickness="1" Padding="13,10,13,10" Margin="6">
    <Border.Effect>
      <DropShadowEffect BlurRadius="14" ShadowDepth="2" Opacity="0.48" Color="#000000"/>
    </Border.Effect>
    <StackPanel>
      <DockPanel Margin="0,0,0,8">
        <StackPanel Orientation="Horizontal" DockPanel.Dock="Left">
          <Ellipse x:Name="LiveDot" Width="8" Height="8" Fill="#3DDC84" Margin="0,0,7,0" VerticalAlignment="Center"/>
          <TextBlock Text="Uso de IA · 7 fuentes" Foreground="#E7E9EE" FontWeight="SemiBold" FontSize="12.5" VerticalAlignment="Center"/>
        </StackPanel>
        <StackPanel Orientation="Horizontal" HorizontalAlignment="Right">
          <TextBlock x:Name="HeaderTotals" Text="..." Foreground="#8A91A3" FontSize="10.5" VerticalAlignment="Center" Margin="0,0,6,0"/>
          <Button x:Name="BtnDash" Content="↗" Width="20" Height="20" Background="Transparent" BorderThickness="0" Foreground="#8A91A3" FontSize="12" Cursor="Hand" ToolTip="Abrir Dashboard Web"/>
          <Button x:Name="BtnCollapse" Content="—" Width="20" Height="20" Background="Transparent" BorderThickness="0" Foreground="#8A91A3" FontSize="11" Cursor="Hand" ToolTip="Modo compacto / expandir"/>
          <Button x:Name="BtnClose" Content="×" Width="20" Height="20" Background="Transparent" BorderThickness="0" Foreground="#8A91A3" FontSize="14" Cursor="Hand" ToolTip="Cerrar widget"/>
        </StackPanel>
      </DockPanel>
      <StackPanel x:Name="BodyPanel">
        <ItemsControl x:Name="RowsList">
          <ItemsControl.ItemTemplate>
            <DataTemplate>
              <Border Background="#171B25" CornerRadius="9" Padding="9,6" Margin="0,0,0,5">
                <StackPanel>
                  <DockPanel>
                    <StackPanel Orientation="Horizontal">
                      <Ellipse Width="7" Height="7" Fill="{Binding DotBrush}" Margin="0,0,6,0" VerticalAlignment="Center"/>
                      <TextBlock Text="{Binding Name}" Foreground="#E7E9EE" FontWeight="SemiBold" FontSize="11.5"/>
                    </StackPanel>
                    <TextBlock Text="{Binding PctLabel}" Foreground="#E7E9EE" FontWeight="SemiBold" FontSize="10.5" HorizontalAlignment="Right"/>
                  </DockPanel>
                  <Grid Height="5" Margin="0,4,0,4">
                    <Border Background="#0B0D12" CornerRadius="2.5"/>
                    <Border CornerRadius="2.5" HorizontalAlignment="Left" Width="{Binding BarWidth}" Background="{Binding BarBrush}"/>
                  </Grid>
                  <DockPanel>
                    <TextBlock Text="{Binding Sub}" Foreground="#8A91A3" FontSize="10"/>
                    <TextBlock Text="{Binding RightMeta}" Foreground="#8A91A3" FontSize="10" HorizontalAlignment="Right"/>
                  </DockPanel>
                </StackPanel>
              </Border>
            </DataTemplate>
          </ItemsControl.ItemTemplate>
        </ItemsControl>
        <DockPanel Margin="0,2,0,0">
          <TextBlock x:Name="StatusText" Text="Clic derecho: opciones · Doble clic: dashboard" Foreground="#687082" FontSize="9.5"/>
        </DockPanel>
      </StackPanel>
    </StackPanel>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader $xaml
$win = [Windows.Markup.XamlReader]::Load($reader)

$screen = [System.Windows.SystemParameters]::WorkArea
$win.Left = $screen.Right - $win.Width - 16
$win.Top  = $screen.Top + 16
if (Test-Path $PosFile) {
  try {
    $pos = Get-Content $PosFile -Raw | ConvertFrom-Json
    if ($pos.left -ge 0 -and $pos.top -ge 0) {
      $win.Left = [double]$pos.left
      $win.Top  = [double]$pos.top
    }
  } catch {}
}

$liveDot      = $win.FindName("LiveDot")
$headerTotals = $win.FindName("HeaderTotals")
$bodyPanel    = $win.FindName("BodyPanel")
$rowsList     = $win.FindName("RowsList")
$statusText   = $win.FindName("StatusText")
$btnDash      = $win.FindName("BtnDash")
$btnCollapse  = $win.FindName("BtnCollapse")
$btnClose     = $win.FindName("BtnClose")

function Save-Pos {
  try {
    @{ left = [Math]::Round($win.Left); top = [Math]::Round($win.Top) } | ConvertTo-Json | Set-Content -Path $PosFile -Encoding UTF8
  } catch {}
}

$win.Add_MouseLeftButtonDown({
  if ($_.ClickCount -eq 2) { Start-Process $DashUrl }
  else {
    try { $win.DragMove(); Save-Pos } catch {}
  }
})
$btnDash.Add_Click({ Start-Process $DashUrl })
$btnCollapse.Add_Click({
  if ($bodyPanel.Visibility -eq [System.Windows.Visibility]::Visible) {
    $bodyPanel.Visibility = [System.Windows.Visibility]::Collapsed
    $btnCollapse.Content = "+"
  } else {
    $bodyPanel.Visibility = [System.Windows.Visibility]::Visible
    $btnCollapse.Content = "—"
  }
})
$btnClose.Add_Click({ Save-Pos; $win.Close() })

# Menú contextual con clic derecho
$menu = New-Object System.Windows.Controls.ContextMenu
$miDash = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "Abrir Dashboard Web" }
$miDash.Add_Click({ Start-Process $DashUrl })
$miRefresh = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "Refrescar ahora" }
$miRefresh.Add_Click({ Update-Widget })
$miTop = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "Siempre visible (TopMost)"; IsCheckable = $true; IsChecked = $true }
$miTop.Add_Click({ $win.Topmost = $miTop.IsChecked })
$miOp100 = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "Opacidad 100%" }
$miOp100.Add_Click({ $win.Opacity = 1.0 })
$miOp85 = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "Opacidad 85%" }
$miOp85.Add_Click({ $win.Opacity = 0.85 })
$miExit = New-Object System.Windows.Controls.MenuItem -Property @{ Header = "Cerrar widget" }
$miExit.Add_Click({ Save-Pos; $win.Close() })
$menu.Items.Add($miDash) | Out-Null
$menu.Items.Add($miRefresh) | Out-Null
$menu.Items.Add($miTop) | Out-Null
$menu.Items.Add($miOp100) | Out-Null
$menu.Items.Add($miOp85) | Out-Null
$menu.Items.Add((New-Object System.Windows.Controls.Separator)) | Out-Null
$menu.Items.Add($miExit) | Out-Null
$win.ContextMenu = $menu

$brushConv = New-Object System.Windows.Media.BrushConverter

function Update-Widget {
  try {
    $snap = Invoke-RestMethod -Uri $ApiUrl -TimeoutSec 2
    $headerTotals.Text = "Hoy $($snap.totalToday) · 1h $($snap.totalHour)"
    $liveDot.Fill = $brushConv.ConvertFromString("#3DDC84")
    $items = foreach ($it in $snap.items) {
      $pct = [Math]::Max(0, [Math]::Min(100, [double]$it.pct))
      $color = if ($pct -ge 90) { "#FF5D6C" } elseif ($pct -ge 70) { "#F5B84A" } else { $it.color }
      $rightText = if ($it.id -eq 'claude_app') { "$($it.todayTokens) · $($it.weekTokens)" }
                   else { "Hoy $($it.todayTokens) · 7d $($it.weekTokens)" }
      [PSCustomObject]@{
        Name      = [string]$it.name
        PctLabel  = [string]$it.pctLabel
        Sub       = [string]$it.sub
        RightMeta = [string]$rightText
        BarWidth  = [double][Math]::Max(6, [int](285 * ($pct / 100.0)))
        BarBrush  = [string]$color
        DotBrush  = [string]$it.color
      }
    }
    $rowsList.ItemsSource = $items
    $statusText.Text = "En vivo $($snap.updatedAt) · 7 fuentes · Doble clic abre dashboard"
  } catch {
    $liveDot.Fill = $brushConv.ConvertFromString("#FF5D6C")
    $statusText.Text = "Reconectando con 127.0.0.1:7420..."
  }
}

Update-Widget
if ($Screenshot) {
  $win.Show()
  $win.UpdateLayout()
  $dpi = 144.0
  $scale = $dpi / 96.0
  $rtb = New-Object System.Windows.Media.Imaging.RenderTargetBitmap ([int]($win.ActualWidth * $scale), [int]($win.ActualHeight * $scale), $dpi, $dpi, [System.Windows.Media.PixelFormats]::Pbgra32)
  $rtb.Render($win)
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
  $fs = [System.IO.File]::OpenWrite($Screenshot)
  $enc.Save($fs)
  $fs.Close()
  $win.Close()
  exit 0
}

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromSeconds(3)
$timer.Add_Tick({ Update-Widget })
$timer.Start()

$win.ShowDialog() | Out-Null
