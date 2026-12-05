' LottoPGC Standalone Desktop App Launcher (Pure ASCII)
Option Explicit

Dim shell, fso, appDir, distIndex, buildCmd, runCmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = appDir

distIndex = appDir & "\dist\index.html"
If Not fso.FileExists(distIndex) Then
  buildCmd = "cmd /c npm.cmd run build"
  shell.Run buildCmd, 1, True
End If

runCmd = "node """ & appDir & "\server\index.mjs"" --open-app --auto-exit"
shell.Run runCmd, 0, False
