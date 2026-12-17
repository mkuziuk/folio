; Native, per-user installation. Register a viewer without taking over defaults.
[Setup]
AppId=app.folio.reader
AppName=Folio
AppVersion={#FolioVersion}
VersionInfoVersion={#FolioVersion}.0
AppPublisher=Folio
AppPublisherURL=https://github.com/mkuziuk/folio
AppSupportURL=https://github.com/mkuziuk/folio/issues
AppUpdatesURL=https://github.com/mkuziuk/folio/releases/latest
DefaultDirName={localappdata}\Programs\Folio
DefaultGroupName=Folio
UninstallDisplayIcon={app}\Folio.exe
PrivilegesRequired=lowest
ArchitecturesAllowed={#FolioArch}
ArchitecturesInstallIn64BitMode={#FolioArch}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\..\dist\Folio.ico
OutputDir=..\..\release\files
OutputBaseFilename={#FolioOutput}
DisableProgramGroupPage=yes
ChangesAssociations=yes

[Files]
Source: "..\..\release\Folio\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Folio"; Filename: "{app}\Folio.exe"; AppUserModelID: "app.folio.reader"

[Registry]
Root: HKCU; Subkey: "Software\Classes\Applications\Folio.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "Folio"; Flags: uninsdeletekey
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
Filename: "{app}\Folio.exe"; Description: "Open Folio"; Flags: nowait postinstall skipifsilent unchecked
