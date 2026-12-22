; Native, per-user installation. Register a viewer without taking over defaults.
[Setup]
AppId=app.folio.reader
AppName=Rillo
AppVersion={#FolioVersion}
VersionInfoVersion={#FolioVersion}.0
AppPublisher=Rillo
AppPublisherURL=https://github.com/mkuziuk/rillo
AppSupportURL=https://github.com/mkuziuk/rillo/issues
AppUpdatesURL=https://github.com/mkuziuk/rillo/releases/latest
DefaultDirName={localappdata}\Programs\Folio
DefaultGroupName=Rillo
UninstallDisplayIcon={app}\Folio.exe
PrivilegesRequired=lowest
ArchitecturesAllowed={#FolioArch}
ArchitecturesInstallIn64BitMode={#FolioArch}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\..\dist\Rillo.ico
OutputDir=..\..\release\files
OutputBaseFilename={#FolioOutput}
DisableProgramGroupPage=yes
ChangesAssociations=yes

[Files]
Source: "..\..\release\Folio\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
Type: files; Name: "{userprograms}\Folio.lnk"; Check: IsOldReaderShortcut

[Icons]
Name: "{userprograms}\Rillo"; Filename: "{app}\Folio.exe"; AppUserModelID: "app.folio.reader"

[Registry]
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "Rillo"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\shell\open\command"; ValueType: string; ValueData: """{app}\Folio.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".epub"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".pdf"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".md"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".markdown"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".mobi"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".fb2"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".djvu"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".cbz"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe\SupportedTypes"; ValueType: string; ValueName: ".txt"; ValueData: ""

[Run]
Filename: "{app}\Folio.exe"; Description: "Open Rillo"; Flags: nowait postinstall skipifsilent unchecked

[Code]
; The old name is common. Only retire a shortcut pointing to this installation.
function IsOldReaderShortcut: Boolean;
var
  Path: String;
  Shell, Shortcut: Variant;
begin
  Result := False;
  Path := ExpandConstant('{userprograms}\Folio.lnk');
  if not FileExists(Path) then Exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Shortcut := Shell.CreateShortcut(Path);
    Result := CompareText(Shortcut.TargetPath, ExpandConstant('{app}\Folio.exe')) = 0;
  except
    Log('Leaving the old shortcut untouched.');
  end;
end;
