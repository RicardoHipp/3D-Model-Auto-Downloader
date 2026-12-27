@echo off
chcp 65001 > nul
echo Verpacke Erweiterung mit 7-Zip...

set "SEVENZIP=C:\Program Files\7-Zip\7z.exe"

if not exist "%SEVENZIP%" (
    echo 7-Zip wurde unter "%SEVENZIP%" nicht gefunden.
    echo Versuche '7z' aus dem System-PATH...
    set "SEVENZIP=7z"
)

rem Dateiname mit Version aus dem Manifest, wie die alten Fassungen:
rem extension_1.5.0.zip, extension_1.6.0.zip ...
for /f "usebackq delims=" %%v in (`powershell -NoProfile -Command "(Get-Content -Raw -Encoding UTF8 manifest.json | ConvertFrom-Json).version"`) do set "VERSION=%%v"
if "%VERSION%"=="" (
    echo FEHLER: Version in manifest.json nicht gefunden.
    pause
    exit /b 1
)
set "ZIPNAME=extension_%VERSION%.zip"
echo Version %VERSION% -^> %ZIPNAME%

rem Gleiche Version noch einmal gebaut: alte Datei ersetzen. 7-Zip wuerde
rem sonst in die vorhandene Zip hineinschreiben statt neu anzufangen.
if exist "%ZIPNAME%" del "%ZIPNAME%"

"%SEVENZIP%" a -tzip "%ZIPNAME%" manifest.json LICENSE LIZENZEN-DRITTER.txt background.js content_isolated.js content_main.js content_dl_main.js content_dl_isolated.js progress_banner.js icon128.png icon_startup.png icons _locales jszip.min.js offscreen.html offscreen.js popup.html popup.js options.html options.js library.html library.js papierkorb.js modern.css model.html model.js model_zip.js model_bildspeicher.js model_stl.js model_3mf.js model_3mf_schreiben.js model_view.js model_step_worker.js model_teile_worker.js model_drei.js model_drei_worker.js model_lesen_worker.js vendor welcome.html welcome.js target_dir.js pruefung.js zip_strom.js import.html import.js import_gruppen.js tags.js explorer_link.js explorer_setup.js home.js -xr!occt-import-js-quelle

if %ERRORLEVEL% equ 0 (
    echo.
    echo ===================================================
    echo ERFOLG: "%ZIPNAME%" wurde erfolgreich erstellt!
    echo ===================================================
) else (
    echo.
    echo FEHLER: Die ZIP-Datei konnte nicht erstellt werden.
)
pause
