; Native, per-user installation. Register a viewer without taking over defaults.
[Setup]
AppId=app.rillo.reader
AppName=Rillo
AppVersion={#RilloVersion}
VersionInfoVersion={#RilloVersion}.0
AppPublisher=Rillo
AppPublisherURL=https://github.com/mkuziuk/rillo
AppSupportURL=https://github.com/mkuziuk/rillo/issues
AppUpdatesURL=https://github.com/mkuziuk/rillo/releases/latest
DefaultDirName={localappdata}\Programs\Rillo
DefaultGroupName=Rillo
UninstallDisplayIcon={app}\Rillo.exe
PrivilegesRequired=lowest
ArchitecturesAllowed={#RilloArch}
ArchitecturesInstallIn64BitMode={#RilloArch}
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
SetupIconFile=..\..\dist\Rillo.ico
OutputDir=..\..\release\files
OutputBaseFilename={#RilloOutput}
DisableProgramGroupPage=yes
ChangesAssociations=yes

[Files]
Source: "..\..\release\Rillo\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\Rillo"; Filename: "{app}\Rillo.exe"; IconFilename: "{app}\Rillo.exe"; AppUserModelID: "app.rillo.reader"

[Registry]
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "Rillo"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\Rillo.exe"",0"
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\shell\open\command"; ValueType: string; ValueData: """{app}\Rillo.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".epub"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".pdf"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".md"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".markdown"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".mobi"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".fb2"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".djvu"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".cbz"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\Applications\Rillo.exe\SupportedTypes"; ValueType: string; ValueName: ".txt"; ValueData: ""

[Run]
Filename: "{app}\Rillo.exe"; Description: "Open Rillo"; Flags: nowait postinstall skipifsilent unchecked
