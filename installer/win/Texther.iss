; spec: BUILD_AND_INSTALL §5.1 & SIMPLE_INSTALLER_PLAN §2 — Texther Windows Installer (Inno Setup 6, no-UAC per-user install, Premiere check, helper stop, beta PlayerDebugMode task, URI, clean upgrade/uninstall)
#define MyAppName "Texther for Premiere Pro"
#ifndef MyAppVersion
  #define MyAppVersion "0.1.0"
#endif
#define MyAppPublisher "Texther Contributors (MIT)"
#define MyAppURL "https://github.com/buczkow-ski/texther"

[Setup]
AppId={{8E9A3F1A-6B2C-4E7D-9B41-3C7D5A1F9E21}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}/issues
AppUpdatesURL={#MyAppURL}/releases
DefaultDirName={userappdata}\Adobe\CEP\extensions\com.texther.premiere
DisableDirPage=yes
DisableProgramGroupPage=yes
UsePreviousPrivileges=no
UsePreviousAppDir=no
PrivilegesRequired=lowest
UninstallFilesDir={localappdata}\Texther\Installer
OutputDir=..\..\dist\installers
OutputBaseFilename=Texther-Setup-{#MyAppVersion}-win-x64
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
LicenseFile=..\..\LICENSE

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "polish"; MessagesFile: "compiler:Languages\Polish.isl"

[CustomMessages]
english.BetaOptions=Beta options (unsigned CEP extension):
english.EnablePlayerDebugMode=Enable unsigned CEP extensions (PlayerDebugMode=1, required for beta)
english.PremiereRunning=Adobe Premiere Pro is currently running. Please save your project and close Premiere Pro, then click Retry.
english.PremiereRunningUninstall=Adobe Premiere Pro is currently running. Please save your project and close Premiere Pro before uninstalling, then click Retry.
english.RemoveSettingsPrompt=Remove Texther settings, macros, and caption sets in %1?
english.RemoveModelsPrompt=Remove downloaded speech models, cache, and logs in %1?
polish.BetaOptions=Opcje wersji beta (niepodpisana wtyczka CEP):
polish.EnablePlayerDebugMode=Włącz obsługę niepodpisanych rozszerzeń CEP (PlayerDebugMode=1, wymagane w wersji beta)
polish.PremiereRunning=Adobe Premiere Pro jest obecnie uruchomione. Zapisz projekt, zamknij Premiere Pro i kliknij Ponów próbę.
polish.PremiereRunningUninstall=Adobe Premiere Pro jest obecnie uruchomione. Zapisz projekt, zamknij Premiere Pro przed odinstalowaniem i kliknij Ponów próbę.
polish.RemoveSettingsPrompt=Usunąć ustawienia, makra i zestawy napisów Texther w %1?
polish.RemoveModelsPrompt=Usunąć pobrane modele mowy AI, cache i logi w %1?

[Tasks]
Name: "playerdebug"; Description: "{cm:EnablePlayerDebugMode}"; GroupDescription: "{cm:BetaOptions}"; Flags: checkedonce

[InstallDelete]
; Purge stale extension files (old hashed JS/CSS chunks, obsolete DLLs) before installing new files
Type: filesandordirs; Name: "{app}\*"

[Files]
Source: "..\..\dist\cep\*"; DestDir: "{app}"; Excludes: ".debug"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
; Set PlayerDebugMode without uninsdeletevalue so pre-existing developer preferences are never wiped on uninstall (M10)
Root: HKCU; Subkey: "Software\Adobe\CSXS.11"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"; Tasks: playerdebug
Root: HKCU; Subkey: "Software\Adobe\CSXS.12"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"; Tasks: playerdebug
Root: HKCU; Subkey: "Software\Adobe\CSXS.13"; ValueType: string; ValueName: "PlayerDebugMode"; ValueData: "1"; Tasks: playerdebug
; Register texther:// URI deep-link scheme (invokes `TextherHelper.exe uri "%1"`)
Root: HKCU; Subkey: "Software\Classes\texther"; ValueType: string; ValueName: ""; ValueData: "URL:Texther Deep Link"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\texther"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\texther\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\bin\win-x64\TextherHelper.exe"" uri ""%1"""

[Code]
function IsPremiereRunning(): Boolean;
var
  ResultCode: Integer;
begin
  Exec('cmd.exe', '/C tasklist /FI "IMAGENAME eq Adobe Premiere Pro.exe" | find /I "Adobe Premiere Pro.exe" >nul', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := (ResultCode = 0);
end;

procedure StopTextherHelper();
var
  ResultCode: Integer;
begin
  // Best-effort graceful shutdown via local session.json, then taskkill fallback so locked helper/DLL files never block upgrade/uninstall
  Exec('powershell.exe',
    '-NoProfile -ExecutionPolicy Bypass -Command "' +
    '$p = Join-Path $env:APPDATA ''Texther\run\session.json''; ' +
    'if (Test-Path $p) { try { $s = Get-Content $p -Raw | ConvertFrom-Json; ' +
    'Invoke-RestMethod -Method Post -Uri (''http://127.0.0.1:'' + $s.port + ''/v1/shutdown'') ' +
    '-Headers @{ Authorization = ''Bearer '' + $s.token } -TimeoutSec 2 | Out-Null } catch {} }"',
    '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('cmd.exe', '/C taskkill /F /IM TextherHelper.exe >nul 2>&1', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(300);
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  while IsPremiereRunning() do
  begin
    if WizardSilent() then
    begin
      Result := False;
      Exit;
    end;
    if MsgBox(CustomMessage('PremiereRunning'), mbConfirmation, MB_RETRYCANCEL) = IDCANCEL then
    begin
      Result := False;
      Exit;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopTextherHelper();
  Result := '';
end;

function InitializeUninstall(): Boolean;
begin
  Result := True;
  while IsPremiereRunning() do
  begin
    if UninstallSilent() then
    begin
      Result := False;
      Exit;
    end;
    if MsgBox(CustomMessage('PremiereRunningUninstall'), mbConfirmation, MB_RETRYCANCEL) = IDCANCEL then
    begin
      Result := False;
      Exit;
    end;
  end;
  StopTextherHelper();
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  RoamingDir: String;
  LocalDir: String;
begin
  if (CurUninstallStep = usPostUninstall) and (not UninstallSilent()) then
  begin
    RoamingDir := ExpandConstant('{userappdata}\Texther');
    if DirExists(RoamingDir) then
    begin
      if MsgBox(FmtMessage(CustomMessage('RemoveSettingsPrompt'), [RoamingDir]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(RoamingDir, True, True, True);
    end;

    LocalDir := ExpandConstant('{localappdata}\Texther');
    if DirExists(LocalDir) then
    begin
      if MsgBox(FmtMessage(CustomMessage('RemoveModelsPrompt'), [LocalDir]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(LocalDir, True, True, True);
    end;
  end;
end;
