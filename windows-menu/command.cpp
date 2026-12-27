// La extensión corre en el sustituto COM de Windows. Solo pasa rutas a la app local.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <filesystem>
#include <string>
#include <vector>
#include <memory>

namespace fs = std::filesystem;

// <raíz>\.vsn-menu\<versión>\{MenuHost.exe, SendToPhone.dll}
static fs::path appPath(HMODULE module) {
    std::wstring path(32768, L'\0');
    DWORD length = GetModuleFileNameW(module, path.data(), static_cast<DWORD>(path.size()));
    if (!length || length == path.size()) throw std::runtime_error("module");
    path.resize(length);
    return fs::path(path).parent_path().parent_path().parent_path() / L"Very Sticky Notes.exe";
}

static HRESULT launch(const fs::path& exe, std::wstring& line) {
    STARTUPINFOW startup{sizeof(startup)};
    PROCESS_INFORMATION child{};
    if (!CreateProcessW(exe.c_str(), line.data(), nullptr, nullptr, FALSE, 0, nullptr,
                        exe.parent_path().c_str(), &startup, &child)) {
        return HRESULT_FROM_WIN32(GetLastError());
    }
    CloseHandle(child.hThread);
    CloseHandle(child.hProcess);
    return S_OK;
}

#ifdef VSN_MENU_HOST
// Activación de la identidad auxiliar. La app principal conserva su perfil habitual.
int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) try {
    auto exe = appPath(nullptr);
    auto line = L"\"" + exe.native() + L"\"";
    return FAILED(launch(exe, line));
} catch (...) { return 1; }
#else
#include <shobjidl.h>
#include <shlwapi.h>
#include <wrl.h>
#include <wrl/module.h>

using namespace Microsoft::WRL;
extern "C" IMAGE_DOS_HEADER __ImageBase;

static fs::path target() {
    return appPath(reinterpret_cast<HMODULE>(&__ImageBase));
}

class __declspec(uuid("79d408c9-fa68-484c-a7cd-a456c5f2c14b")) SendToPhone final
    : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IExplorerCommand> {
public:
    HRESULT STDMETHODCALLTYPE GetTitle(IShellItemArray*, PWSTR* title) override {
        return SHStrDupW(L"Enviar a mi celular", title);
    }
    HRESULT STDMETHODCALLTYPE GetIcon(IShellItemArray*, PWSTR* icon) override try {
        return SHStrDupW((target().native() + L",0").c_str(), icon);
    } catch (...) { return E_FAIL; }
    HRESULT STDMETHODCALLTYPE GetToolTip(IShellItemArray*, PWSTR* tip) override {
        return SHStrDupW(L"Enviar por la red local con Very Sticky Notes", tip);
    }
    HRESULT STDMETHODCALLTYPE GetCanonicalName(GUID* id) override {
        *id = __uuidof(SendToPhone);
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetState(IShellItemArray* items, BOOL, EXPCMDSTATE* state) override {
        *state = ECS_HIDDEN;
        DWORD count = 0;
        SFGAOF attrs = 0;
        if (items && SUCCEEDED(items->GetCount(&count)) && count &&
            SUCCEEDED(items->GetAttributes(SIATTRIBFLAGS_AND, SFGAO_FILESYSTEM, &attrs)) &&
            (attrs & SFGAO_FILESYSTEM)) *state = ECS_ENABLED;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE GetFlags(EXPCMDFLAGS* flags) override {
        *flags = ECF_DEFAULT;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE EnumSubCommands(IEnumExplorerCommand** children) override {
        *children = nullptr;
        return E_NOTIMPL;
    }
    HRESULT STDMETHODCALLTYPE Invoke(IShellItemArray* items, IBindCtx*) override try {
        DWORD count = 0;
        if (!items || FAILED(items->GetCount(&count)) || !count) return E_INVALIDARG;
        const auto exe = target();
        const auto prefix = L"\"" + exe.native() + L"\" --send-phone";
        std::vector<std::wstring> batches{prefix};
        for (DWORD i = 0; i < count; ++i) {
            ComPtr<IShellItem> item;
            HRESULT hr = items->GetItemAt(i, &item);
            if (FAILED(hr)) return hr;
            PWSTR raw = nullptr;
            hr = item->GetDisplayName(SIGDN_FILESYSPATH, &raw);
            if (FAILED(hr)) return hr;
            std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> owned(raw, CoTaskMemFree);
            fs::path path(raw);
            if (!path.is_absolute() || !path.has_filename() || wcschr(raw, L'"')) return E_INVALIDARG;
            auto arg = L" \"" + path.native() + L"\"";
            // CreateProcessW admite 32767 caracteres, incluido el terminador.
            if (prefix.size() + arg.size() >= 32767) return HRESULT_FROM_WIN32(ERROR_FILENAME_EXCED_RANGE);
            if (batches.back().size() + arg.size() >= 32767) batches.push_back(prefix);
            batches.back() += arg;
        }
        for (auto& line : batches) {
            HRESULT hr = launch(exe, line);
            if (FAILED(hr)) return hr;
        }
        return S_OK;
    } catch (...) { return E_FAIL; }
};

CoCreatableClass(SendToPhone);

STDAPI DllGetClassObject(REFCLSID clsid, REFIID iid, void** object) {
    return Module<InProc>::GetModule().GetClassObject(clsid, iid, object);
}
STDAPI DllCanUnloadNow() {
    return Module<InProc>::GetModule().GetObjectCount() == 0 ? S_OK : S_FALSE;
}
#endif
