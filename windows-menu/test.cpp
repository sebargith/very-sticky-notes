// Comprueba una selección mixta sin enviar nada ni abrir la app instalada.
// La prueba se copia como ejecutable receptor en un directorio temporal exclusivo.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shlobj.h>
#include <wrl/client.h>
#include <filesystem>
#include <fstream>
#include <string>
#include <iostream>
#include <stdexcept>

namespace fs = std::filesystem;
using Microsoft::WRL::ComPtr;
static void check(HRESULT hr) {
    if (FAILED(hr)) {
        std::cerr << std::hex << hr << std::endl;
        throw std::runtime_error("COM");
    }
}
static constexpr GUID id{0x79d408c9,0xfa68,0x484c,{0xa7,0xcd,0xa4,0x56,0xc5,0xf2,0xc1,0x4b}};

int wmain(int argc, wchar_t** argv) try {
    const fs::path root = fs::current_path();
    const auto file = root / L"imagen con ñ & 100%.png";
    const auto dir = root / L"carpeta de prueba";
    if (argc == 4 && std::wstring(argv[1]) == L"--send-phone") {
        if (file == argv[2] && dir == argv[3]) std::ofstream(root / "recibido.ok") << "ok";
        return 0;
    }

    check(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
    ComPtr<IExplorerCommand> command;
    const bool registered = argc == 2 && std::wstring(argv[1]) == L"--registered";
    if (registered) {
        check(CoCreateInstance(id, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(&command)));
    } else {
        if (argc != 1 || !fs::create_directory(root / ".vsn-menu")) return 2;
        const auto staging = root / ".vsn-menu" / "test";
        fs::create_directory(staging);
        fs::copy_file(root / "SendToPhone.dll", staging / "SendToPhone.dll");
        fs::copy_file(root / "MenuTest.exe", root / "Very Sticky Notes.exe");
        auto module = LoadLibraryW((staging / "SendToPhone.dll").c_str());
        if (!module) return 3;
        auto factory = reinterpret_cast<decltype(&DllGetClassObject)>(GetProcAddress(module,"DllGetClassObject"));
        if (!factory) return 4;
        ComPtr<IClassFactory> maker;
        check(factory(id, IID_PPV_ARGS(&maker)));
        check(maker->CreateInstance(nullptr, IID_PPV_ARGS(&command)));
    }
    PWSTR title = nullptr;
    check(command->GetTitle(nullptr, &title));
    if (!title || wcscmp(title, L"Enviar a mi celular") != 0) return 5;
    CoTaskMemFree(title);
    EXPCMDSTATE state;
    check(command->GetState(nullptr, FALSE, &state));
    if (state != ECS_HIDDEN) return 6;
    std::ofstream(file) << "VSN";
    fs::create_directory(dir);
    PIDLIST_ABSOLUTE paths[2]{};
    check(SHParseDisplayName(file.c_str(), nullptr, &paths[0], 0, nullptr));
    check(SHParseDisplayName(dir.c_str(), nullptr, &paths[1], 0, nullptr));
    ComPtr<IShellItemArray> items;
    PCIDLIST_ABSOLUTE view[]{paths[0], paths[1]};
    check(SHCreateShellItemArrayFromIDLists(2, view, &items));
    for (auto p : paths) CoTaskMemFree(p);
    check(command->GetState(items.Get(), FALSE, &state));
    if (state != ECS_ENABLED) return 7;
    if (registered) {
        // Nunca invocar el comando real contra el celular vinculado.
        std::cout << "COM registrado: comando disponible para archivo y carpeta." << std::endl;
        return 0;
    }
    check(command->Invoke(items.Get(), nullptr));
    for (int i = 0; i < 100 && !fs::exists(root / "recibido.ok"); ++i) Sleep(50);
    if (!fs::exists(root / "recibido.ok")) return 8;
    std::cout << "Seleccion recibida por el ejecutable simulado." << std::endl;
    return 0;
} catch (...) { return 1; }
