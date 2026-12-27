Браузер на базе Firefox для Windows x64.

## Сборка

Нужны Windows x64, Python 3.10+, 7-Zip, компилятор .NET Framework 4 и зависимости из `source/refresh.py`. Для новой сборки на базе последнего Firefox запустите `Update.cmd`. Сценарий проверяет подпись дистрибутива Mozilla и создаёт отдельную папку рядом с проектом.

Для сборки на фиксированной версии используйте распакованную папку `core` из полного дистрибутива Firefox для Windows на русском языке. В сборке 0.1.3 использован Firefox 162.0.2. Команды выполняются из корня проекта в чистой рабочей копии.

```powershell
python -m pip install pillow==13.0.0 resvg-py==0.6.0
python source/build.py C:\Build\core
python source/installer.py C:\Build\core C:\Build\wix314-binaries C:\Build\out
```

Для последней команды нужен WiX Toolset 3.14.1. Каталог WiX должен содержать `candle.exe`, `light.exe` и `WixUIExtension.dll`. Установщик собирается из чистого движка и исходников. Сборка для новой версии Firefox может потребовать адаптации патчей в `source/build.py`.

## Компоненты

Vela - независимая сборка. Сведения о ревизии Mozilla и лицензиях приведены в [NOTICE.txt](NOTICE.txt) и на странице `about:license`.
