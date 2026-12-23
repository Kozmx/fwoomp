; iscc /DVersion=1.0.0 packaging\installer.iss   (after PyInstaller has filled dist\Fwoomp)
#ifndef Version
  #define Version "0.0.0"
#endif
[Setup]
AppId={{6B0F3A52-7C1E-4C57-9B7E-2F6E0F0A71D4}
AppName=Fwoomp
AppVersion={#Version}
AppPublisher=kozmx
AppPublisherURL=https://github.com/Kozmx/fwoomp
DefaultDirName={autopf}\Fwoomp
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
LicenseFile=..\LICENSE
SetupIconFile=..\src\fwoomp\static\fwoomp.ico
UninstallDisplayIcon={app}\Fwoomp.exe
OutputDir=..\dist
OutputBaseFilename=Fwoomp-{#Version}-Setup
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"
[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"
[Files]
Source: "..\dist\Fwoomp\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
[Icons]
Name: "{autoprograms}\Fwoomp"; Filename: "{app}\Fwoomp.exe"; AppUserModelID: "Fwoomp.Fwoomp"
Name: "{autodesktop}\Fwoomp"; Filename: "{app}\Fwoomp.exe"; AppUserModelID: "Fwoomp.Fwoomp"; Tasks: desktopicon
[Run]
Filename: "{app}\Fwoomp.exe"; Description: "{cm:LaunchProgram,Fwoomp}"; Flags: nowait postinstall skipifsilent
