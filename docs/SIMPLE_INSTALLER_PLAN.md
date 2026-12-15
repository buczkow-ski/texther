# Texther • Plan prostego instalatora

**Cel dla montażysty** — pobierz jeden plik, zamknij Premiere Pro, wybierz „Instaluj”, a po ponownym uruchomieniu programu otwórz `Window → Extensions → Texther`. Instalacja dla bieżącego użytkownika działa bez konta administratora, terminala i połączenia z siecią. Pierwszą transkrypcję poprzedza pobranie modelu za zgodą użytkownika lub import pliku.

## 1. Stan obecny i przeszkody

| Element | Działa dziś | Do zmiany |
| --- | --- | --- |
| Windows | `installer/win/Texther.iss` buduje wersjonowany EXE. Obsługuje tryb użytkownika, ostrzeżenie o otwartym Premiere, zatrzymanie helpera, URI i deinstalację. | Dialog podwyższenia uprawnień, możliwość kontynuacji z otwartym projektem, bezwarunkowy zapis PlayerDebugMode i kasowanie całego `{app}\*` przy aktualizacji. |
| macOS | `scripts/mac-universal.sh` łączy architektury. `installer/mac/build-pkg.sh` tworzy PKG, DMG i skrypt usuwania. Podpisuje kod ad hoc lub Developer ID Application. | Zapis do systemowego `/Library`, deinstalacja przez sudo, wymuszony tryb debugowania, brak podpisu PKG i notaryzacji w CI. |
| CEP | `scripts/package-cep.mjs` tworzy ZIP bez `.debug` oraz opcjonalnie ZXP po ustawieniu `ZXP_CERT_P12`. | Oba instalatory kopiują `dist/cep`. Samo utworzenie ZXP nie dostarcza im podpisanej zawartości. ZIP i ZXP zostawić jako warianty ręczne. |
| Publikacja | `.github/workflows/release.yml` dla tagów `v*` buduje i wysyła artefakty do Actions. | Brakuje publicznego wydania opisanego w §7.3 [instrukcji budowania](BUILD_AND_INSTALL.md). Artefakty CI nie zasilają przycisków pobierania na stronie. |

`scripts/dev-link-cep.mjs` zastępuje katalog rozszerzenia dowiązaniem, a `scripts/player-debug-mode.mjs` zapisuje 1 lub 0 w obu wersjach CSXS. To narzędzia deweloperskie. Instalator musi rozpoznać istniejące dowiązanie lub junction i zatrzymać się bez modyfikowania celu.

## 2. Windows • Texther-Setup.exe

1. Zachować obecny `AppId` i `PrivilegesRequired=lowest`. Usunąć `PrivilegesRequiredOverridesAllowed=dialog`, ustawić `UsePreviousPrivileges=no`, `UsePreviousAppDir=no`, `DisableDirPage=yes` i stały katalog `{userappdata}\Adobe\CEP\extensions\com.texther.premiere`. Wykryć wcześniejszą kopię systemową i wyjaśnić jej osobne usunięcie. Bez żądania UAC w instalacji użytkownika.
2. Przed zapisem i usuwaniem pokazać „Zapisz projekt i zamknij Premiere Pro” z wyborem „Sprawdź ponownie” lub „Anuluj”. Nigdy nie zamykać edytora automatycznie. Wysłać istniejące żądanie zamknięcia helpera, odczekać i ewentualnie zatrzymać tylko własny `TextherHelper.exe` po sprawdzeniu ścieżki i właściciela procesu.
3. Umieścić CEP wraz z `bin\win-x64` w `%APPDATA%\Adobe\CEP\extensions\com.texther.premiere`. Zostawić ustawienia i presety w `%APPDATA%\Texther`, a modele, cache i logi w `%LOCALAPPDATA%\Texther`. Zastąpić szerokie `[InstallDelete]` listą plików poprzedniej wersji. Przechowywać deinstalator poza podpisanym CEP, np. w `{localappdata}\Texther\Installer`. Przy błędzie przywrócić poprzednią wersję.
4. Utrzymać `HKCU\Software\Classes\texther` z wartością `URL Protocol` oraz poleceniem `"{app}\bin\win-x64\TextherHelper.exe" uri "%1"`. Przy usuwaniu zwolnić tylko własną rejestrację.
5. Na jednym ekranie pokazać opcje bety i modelu. Po instalacji i tylko za zgodą użytkownika wywołać z katalogu `bin\win-x64` kolejno `TextherHelper.exe models download whisper-large-v3-turbo-q5_0` (około 574 MB), `TextherHelper.exe models download silero-vad-v5.1.2` i `TextherHelper.exe models verify`. Sprawdzić kody wyjścia i zgodność SHA-256 z `models/manifest.json`. Pokazać postęp i „Pomiń”. Błąd sieci nie przerywa instalacji.
6. W **Ustawienia → Aplikacje → Zainstalowane aplikacje** zachować wpis Inno Setup. Po wyborze „Odinstaluj” zadać jedno pytanie „Zachować modele i presety?” z domyślną odpowiedzią „Tak”. Pokazać zakres kasowania przed potwierdzeniem. W trybie cichym zachować dane.

**Najprostszy bootstrap** — kompilować jeden samowystarczalny EXE przez Inno Setup 6 lokalnie lub na runnerze Windows. PowerShell na maszynie budującej może jedynie wywołać kompilator i sprawdzić kod wyjścia. Po stronie montażysty nie potrzeba Node, Pythona ani osobnego programu do rozpakowywania. Nie pobierać z sieci skryptu do uruchomienia.

## 3. macOS • Texther-Installer.dmg

1. Pozostawić kompilację Metal dla `arm64` i `x86_64` oraz `lipo` dla każdego Mach-O. Ustawić minimum macOS 12. Przygotować komponent `pkgbuild` z drzewem `Library/Application Support/Adobe/CEP/extensions/com.texther.premiere` względem domeny docelowej i wyłączyć relokację helpera.
2. Zbudować pakiet produktu przez `productbuild --distribution`. W [Distribution.xml](https://developer.apple.com/library/archive/documentation/DeveloperTools/Reference/DistributionDefinitionRef/Chapters/Distribution_XML_Ref.html) ustawić `<domains enable_currentUserHome="true" enable_localSystem="false" enable_anywhere="false"/>`. Zweryfikować wynik w `~/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere`. Nie wpisywać dosłownego `~` do ścieżki instalacyjnej. Usunąć założenia o root, sudo i użytkowniku konsoli ze skryptów.
3. Przed instalacją zastosować tę samą blokadę otwartego Premiere i procedurę zamknięcia własnego helpera. Po instalacji zarejestrować w LaunchServices przez `lsregister -f` plik `bin/macos/TextherHelper.app` z docelowego katalogu. Deklaracja `texther://` już jest w `native/helper/resources/mac/Info.plist.in`.
4. W panelu skrótów objaśnić **Prywatność i ochrona → Dostępność**. Same globalne skróty Carbon działają bez tego uprawnienia. Prosić o nie dopiero przy poleceniu SearchBar lub makrze symulującym klawisze. Po aktualizacji ad hoc może być konieczna ponowna zgoda.
5. Ułożyć w Finderze dwie ikony na tle z krótką instrukcją, `Texther-Installer.pkg` oraz `Uninstall Texther.command`. Zbudować tymczasowy zapisywalny obraz, ustawić tło i pozycje, odmontować i skonwertować do UDZO. Deinstalator bez sudo ma wyrejestrować aplikację, usunąć własny CEP i zapytać o zachowanie `~/Library/Application Support/Texther` i `~/Library/Caches/Texther`. Domyślnie zachować oba.

## 4. Trzy etapy wydania

**A • Beta bez certyfikatów wydawcy.** Obecne paczki można budować poleceniami poniżej. Najpierw przygotować natywny runtime w `dist/native` zgodnie z [§4.2–4.3](BUILD_AND_INSTALL.md) i uruchomić w katalogu repozytorium kolejno `npm ci`, `npm run build`, `npm run package:cep`. Potem wybrać polecenie dla danej platformy.

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
iscc "/DMyAppVersion=$version" installer\win\Texther.iss
if ($LASTEXITCODE -ne 0) { throw 'Błąd Inno Setup' }
```

```bash
bash installer/mac/build-pkg.sh
```

Przed publiczną betą dodać opcję „Włącz obsługę niepodpisanych rozszerzeń CEP” w `[Tasks]` Inno oraz jako opcjonalny komponent PKG. Poinformować, że zmiana obejmuje również inne rozszerzenia i że przy wyłączonej opcji niepodpisany panel może się nie pojawić. Po zgodzie zapisać `PlayerDebugMode=1` w `HKCU\Software\Adobe\CSXS.11` i `CSXS.12` (REG_SZ) lub w preferencjach `com.adobe.CSXS.11` i `.12` bieżącego użytkownika. Przy pierwszej zmianie zapamiętać wcześniejszą wartość, typ lub brak klucza. Przy usuwaniu lub migracji do produkcji odtworzyć stan tylko wtedy, gdy nadal obowiązuje własny wpis.

Dodać do CI zadanie `publish` zależne od obu kompilacji, z `contents: write` wyłącznie w tym zadaniu. Sprawdzić tag względem wersji, nadać plikom publiczne nazwy EXE, DMG i PKG z tego planu, wygenerować wspólne `SHA256SUMS.txt` z nazwami bez ścieżek i utworzyć szkic wydania. Po testach opublikować jako prerelease. W opisie wyjaśnić możliwy komunikat SmartScreen lub Gatekeeper o niezweryfikowanym wydawcy, podać sposób porównania sumy i zalecić przerwanie instalacji w razie wątpliwości. Nie wyłączać zabezpieczeń systemowych.

**B • Produkcja.** Podpisać najpierw pliki natywne (Windows Authenticode z SHA-256 i znacznikiem czasu, macOS Developer ID Application od bibliotek do aplikacji z hardened runtime). Następnie wykonać `ZXPSignCmd`, zweryfikować ZXP i użyć jego rozpakowanej zawartości z `META-INF/signatures.xml` bez dalszych zmian w obu instalatorach. Zachować prawa wykonywania na Macu. Nie zapisywać PlayerDebugMode. Brak wymaganego podpisu przerywa wydanie.

Podpisać EXE i deinstalator, PKG certyfikatem Developer ID Installer, a DMG certyfikatem Developer ID Application. Dla każdego osobno publikowanego produktu macOS wykonać `xcrun notarytool submit "$file" --keychain-profile Texther --wait`, wymagać wyniku Accepted, potem `xcrun stapler staple "$file"` i `xcrun stapler validate "$file"`. Najpierw ukończyć osobny PKG, potem włożyć go do DMG. Sumy obliczyć na końcu. Celem jest instalacja bez ostrzeżeń na czystym systemie. [Podpis nie gwarantuje reputacji SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation). [Apple opisuje kolejność podpisywania i notaryzacji](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution).

**C • Aktualizacje na życzenie.** Domyślnie wyłączone. Wyłącznie po kliknięciu „Sprawdź wersję” pobrać numer wydania i adres instalatora przez HTTPS, porównać SemVer lokalnie i pokazać „Pobierz aktualizację”. Bez identyfikatorów, danych projektu, automatycznego uruchamiania i odpytywania w tle. Brak sieci nie blokuje panelu.

## 5. Lista plików do wdrożenia

- [ ] `installer/win/Texther.iss` — ścieżki, opcje, migracja, aktualizacja, deinstalacja i podpis.
- [ ] `installer/mac/build-pkg.sh`, nowe `installer/mac/Distribution.xml`, `installer/mac/Uninstall Texther.command`, `installer/mac/background.png` — domena użytkownika, komponent bety, styl DMG i podpisy.
- [ ] `scripts/mac-universal.sh`, `scripts/package-cep.mjs` — walidacja obu architektur i osobny zweryfikowany katalog dla instalatorów produkcyjnych.
- [ ] `.github/workflows/release.yml`, `docs/BUILD_AND_INSTALL.md`, `website/index.html` — publikacja, sumy, zgodność adresu repozytorium z wydaniem i instrukcja PL/EN.
- [ ] `src/panel/shell/settings-modal.ts` — objaśnienia uprawnień i przycisk sprawdzania wersji w fazie C. W `tests/arch/dist-safety.test.ts` zastąpić test wymagający globalnego `pkill` testem zamknięcia tylko własnego helpera.
- [ ] Nowe `installer/win/verify.ps1` i `installer/mac/verify.sh` — zapisać poniższe testy na maszynach testowych. Nie uruchamiać skryptów deweloperskich w instalatorach.

## 6. Weryfikacja po instalacji

Uruchomić w profilu zwykłego użytkownika po instalacji **docelowej**. Dla produkcji ustawić `TEXTHER_PRODUCTION=1` i użyć czystego profilu bez trybu debugowania. Poniższe testy są tylko do odczytu.

```powershell
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.texther.premiere'
$exe = Join-Path $root 'bin\win-x64\TextherHelper.exe'
foreach ($file in @('CSXS\manifest.xml','panel\index.html','jsx\texther.jsx','bin\win-x64\TextherHelper.exe','bin\win-x64\whisper.dll')) {
  if (-not (Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) { throw $file }
}
if (Test-Path -LiteralPath "$root\.debug") { throw '.debug' }
$key = Get-Item -LiteralPath 'HKCU:\Software\Classes\texther\shell\open\command'
if ($key.GetValue('') -ne ('"{0}" uri "%1"' -f $exe)) { throw 'texther://' }
$id = '{8E9A3F1A-6B2C-4E7D-9B41-3C7D5A1F9E21}_is1'
Get-Item -LiteralPath "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$id" | Out-Null
if ($env:TEXTHER_PRODUCTION -eq '1') {
  Get-Item -LiteralPath "$root\META-INF\signatures.xml" | Out-Null
  if ((Get-AuthenticodeSignature -FilePath $exe).Status -ne 'Valid') { throw 'Authenticode' }
  foreach ($v in 11,12) {
    $value = Get-ItemPropertyValue "HKCU:\Software\Adobe\CSXS.$v" PlayerDebugMode -ErrorAction SilentlyContinue
    if ($value -eq '1') { throw "CSXS.$v" }
  }
}
'OK'
```

```bash
#!/usr/bin/env bash
set -euo pipefail
root="$HOME/Library/Application Support/Adobe/CEP/extensions/com.texther.premiere"
app="$root/bin/macos/TextherHelper.app"
exe="$app/Contents/MacOS/TextherHelper"
for f in CSXS/manifest.xml panel/index.html jsx/texther.jsx; do test -s "$root/$f"; done
test ! -e "$root/.debug"
test -x "$exe"
lipo "$exe" -verify_arch arm64 x86_64
codesign --verify --deep --strict "$app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes:0:CFBundleURLSchemes:0' "$app/Contents/Info.plist")" = texther
if [[ "${TEXTHER_PRODUCTION:-0}" == 1 ]]; then
  test -s "$root/META-INF/signatures.xml"
  spctl --assess --type execute "$app"
  for v in 11 12; do
    test "$(defaults read "com.adobe.CSXS.$v" PlayerDebugMode 2>/dev/null || true)" != 1
  done
fi
echo OK
```

**Odbiór ręczny** — Windows 10 22H2/11 x64 i macOS 12+ na Intel oraz Apple Silicon, z kompatybilnymi wydaniami Premiere 25–27.

1. Sprawdzić blokadę otwartego projektu, betę z obiema pozycjami przełącznika i start podpisanej wersji bez PlayerDebugMode.
2. Po otwarciu panelu wywołać `Start-Process 'texther://tool/zoom'` w PowerShell lub `open 'texther://tool/zoom'` na Macu. Powinna otworzyć się karta Zoom. Na Macu sprawdzić osobno skrót globalny bez Dostępności i makro klawiaturowe po przyznaniu zgody.
3. Odmówić pobierania, odłączyć sieć, zaimportować model i wykonać transkrypcję. Powtórzyć test z pobraniem modelu przy instalacji.
4. Sprawdzić aktualizację z zachowaniem presetów, przerwany zapis oraz oba warianty deinstalacji. Po usunięciu zweryfikować stan danych, przywrócenie preferencji CEP i brak osieroconej rejestracji URI.
