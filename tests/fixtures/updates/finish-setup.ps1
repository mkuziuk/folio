# The reader has already passed this exact verified EXE to shell.openPath.
# Only advance Inno Setup's own wizard on a disposable runner. Ignore any
# other windows, including system warnings.
param([Parameter(Mandatory=$true)] [string] $File)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable runner required' }

Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class Wizard {
    public delegate bool Visit(IntPtr window, IntPtr data);
    [DllImport("user32")] static extern bool EnumWindows(Visit visit, IntPtr data);
    [DllImport("user32")] static extern bool EnumChildWindows(IntPtr parent, Visit visit, IntPtr data);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int capacity);
    [DllImport("user32")] static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32")] static extern bool PostMessage(IntPtr window, int msg, IntPtr w, IntPtr l);
    static string Name(IntPtr w) {
        var s = new StringBuilder(128);
        GetClassName(w, s, s.Capacity);
        return s.ToString();
    }
    public static string Next(int id) {
        string action = "";
        EnumWindows((root, data) => {
            int pid;
            GetWindowThreadProcessId(root, out pid);
            if (pid != id || Name(root) != "TWizardForm" || !IsWindowVisible(root)) return true;
            EnumChildWindows(root, (child, more) => {
                if (Name(child) != "TNewButton" || !IsWindowVisible(child) || !IsWindowEnabled(child)) return true;
                var text = new StringBuilder(128);
                GetWindowText(child, text, text.Capacity);
                string label = text.ToString().Replace("&", "").Trim();
                if (label != "Next >" && label != "Install" && label != "Finish") return true;
                action = label;
                PostMessage(child, 0x00F5, IntPtr.Zero, IntPtr.Zero); // BM_CLICK
                return false;
            }, IntPtr.Zero);
            return action == "";
        }, IntPtr.Zero);
        return action;
    }
}
'@
$setup = Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($File)) -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $File }
if (-not $setup) { throw 'The downloaded Setup did not start' }
$until = [DateTime]::UtcNow.AddSeconds(120)
$actions = @()
while (!$setup.HasExited -and [DateTime]::UtcNow -lt $until) {
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId = $($setup.Id)"
    foreach ($child in $children) {
        if ($child.Name -notlike '*.tmp') { continue }
        $action = [Wizard]::Next($child.ProcessId)
        if ($action) {
            Write-Host "Folio Setup $action"
            $actions += $action
        }
    }
    Start-Sleep -Milliseconds 500
}
if (!$setup.HasExited) {
    $children | Select-Object Name, ProcessId | Out-Host
    throw 'The Folio wizard did not finish'
}
if ($setup.ExitCode -ne 0 -or $actions -notcontains 'Finish') { throw 'The Folio update failed' }
