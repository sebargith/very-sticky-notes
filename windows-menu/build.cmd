@echo off
setlocal
call "%~1\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set "flags=/nologo /std:c++17 /utf-8 /MT /EHsc /O2 /W4 /DUNICODE /D_UNICODE /guard:cf"
cl %flags% /LD "%~dp0command.cpp" /Fe:SendToPhone.dll /link /export:DllGetClassObject,PRIVATE /export:DllCanUnloadNow,PRIVATE /guard:cf shlwapi.lib ole32.lib runtimeobject.lib || exit /b 1
cl %flags% /DVSN_MENU_HOST "%~dp0command.cpp" /Fe:MenuHost.exe /link /subsystem:windows /guard:cf /manifest:embed /manifestinput:"%~dp0host.manifest" || exit /b 1
cl %flags% "%~dp0test.cpp" /Fe:MenuTest.exe /link /guard:cf shell32.lib ole32.lib || exit /b 1
