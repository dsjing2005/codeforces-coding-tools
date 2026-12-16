#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>

#include "local_model_process.h"
#include "common.h"

#include <cwchar>
#include <filesystem>
#include <type_traits>
#include <vector>

namespace {

struct CloseHandleOnExit {
    void operator()(HANDLE handle) const { if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle); }
};
using Handle = std::unique_ptr<void, CloseHandleOnExit>;
namespace fs = std::filesystem;

fs::path configuredPath(const wchar_t *name) {
    const auto size = GetEnvironmentVariableW(name, nullptr, 0);
    if (!size) return {};
    std::wstring value(size, L'\0');
    const auto length = GetEnvironmentVariableW(name, value.data(), size);
    if (!length || length >= size) return {};
    value.resize(length);
    return fs::path(value);
}

std::vector<wchar_t> modelEnvironment() {
    const auto strings = GetEnvironmentStringsW();
    if (!strings) throw ApiError(503, "无法准备本地模型进程");
    const std::unique_ptr<wchar_t, decltype(&FreeEnvironmentStringsW)> environment(strings, FreeEnvironmentStringsW);
    std::vector<wchar_t> block;
    for (auto entry = strings; *entry; entry += std::wcslen(entry) + 1) {
        if (_wcsnicmp(entry, L"PGPASSWORD=", 11) == 0) continue;
        block.insert(block.end(), entry, entry + std::wcslen(entry) + 1);
    }
    if (block.empty()) block.push_back(L'\0');
    block.push_back(L'\0');
    return block;
}

}  // namespace

struct LocalModelProcess::Handles {
    Handle reservation;
    Handle job;
    Handle process;
};

LocalModelProcess::LocalModelProcess(int port) : handles_(std::make_unique<Handles>()) {
    const auto root = configuredPath(L"CF_LOCAL_MODEL_ROOT");
    const auto logDir = configuredPath(L"CF_LOCAL_MODEL_LOG_DIR");
    const auto executable = root / L"tools/llama.cpp/llama-server.exe";
    const auto weights = root / L"data/models/Qwen3.5-4B-Q4_K_M.gguf";
    if (root.empty() || !fs::is_regular_file(executable)) {
        throw ApiError(503, "本地 llama-server 未安装，请检查 tools/llama.cpp");
    }
    if (!fs::is_regular_file(weights)) {
        throw ApiError(503, "本地 Qwen 权重缺失，请检查 data/models/Qwen3.5-4B-Q4_K_M.gguf");
    }
    if (logDir.empty()) throw ApiError(503, "本地模型日志目录未配置，请用 Start.cmd 启动项目");

    // A separate offline instance must not allocate another copy of the same weights.
    const auto name = L"Local\\CFGuide-Qwen-" + std::to_wstring(fs::hash_value(fs::weakly_canonical(weights)));
    const auto reservation = CreateMutexW(nullptr, FALSE, name.c_str());
    const auto exists = GetLastError()==ERROR_ALREADY_EXISTS;
    handles_->reservation.reset(reservation);
    if (!reservation || exists)
        throw ApiError(503, "同一模型已由其他实例加载，请等待评测结束或关闭另一实例");

    handles_->job.reset(CreateJobObjectW(nullptr, nullptr));
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!handles_->job || !SetInformationJobObject(handles_->job.get(), JobObjectExtendedLimitInformation,
                                                    &limits, sizeof(limits))) {
        throw ApiError(503, "无法创建本地模型进程组");
    }

    SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    const auto log = [&](const wchar_t *name) {
        return Handle(CreateFileW((logDir / name).c_str(), GENERIC_WRITE, FILE_SHARE_READ, &inherit,
                                  CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr));
    };
    const auto output = log(L"model.out.log");
    const auto error = log(L"model.err.log");
    const Handle input(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit,
                                  OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr));
    if (output.get() == INVALID_HANDLE_VALUE || error.get() == INVALID_HANDLE_VALUE ||
        input.get() == INVALID_HANDLE_VALUE) {
        throw ApiError(503, "无法打开本地模型日志或输入句柄");
    }

    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 2, 0, &size);
    std::vector<unsigned char> storage(size);
    const auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if (!InitializeProcThreadAttributeList(attributes, 2, 0, &size)) {
        throw ApiError(503, "无法准备本地模型进程");
    }
    const std::unique_ptr<std::remove_pointer_t<LPPROC_THREAD_ATTRIBUTE_LIST>, decltype(&DeleteProcThreadAttributeList)>
        releaseAttributes(attributes, DeleteProcThreadAttributeList);
    HANDLE inherited[] = {input.get(), output.get(), error.get()};
    HANDLE jobs[] = {handles_->job.get()};
    if (!UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherited, sizeof(inherited), nullptr, nullptr) ||
        !UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST, jobs, sizeof(jobs), nullptr, nullptr)) {
        throw ApiError(503, "无法设置本地模型的进程归属");
    }
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = input.get();
    startup.StartupInfo.hStdOutput = output.get();
    startup.StartupInfo.hStdError = error.get();
    startup.lpAttributeList = attributes;
    PROCESS_INFORMATION info{};
    auto arguments = L"\"" + executable.wstring() + L"\" -m \"" + weights.wstring() +
        L"\" --host 127.0.0.1 --port " + std::to_wstring(port) +
        L" --alias qwen-feedback -c 16384 -np 1 -ngl 99 -b 512 -ub 256 --no-webui";
#ifdef CF_SOLVER_THINKING
    arguments += L" --reasoning on --reasoning-format deepseek";
#ifdef CF_THINKING_PROBE
    arguments += L" --reasoning-budget 1024";
#endif
#else
    arguments += L" --reasoning off";
#endif
    auto environment = modelEnvironment();
    if (!CreateProcessW(executable.c_str(), arguments.data(), nullptr, nullptr, TRUE,
                        EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
                        environment.data(), executable.parent_path().c_str(), &startup.StartupInfo, &info)) {
        throw ApiError(503, "无法启动本地 llama-server，请检查程序和运行库");
    }
    const Handle thread(info.hThread);
    handles_->process.reset(info.hProcess);
}

LocalModelProcess::~LocalModelProcess() = default;

bool LocalModelProcess::running() const {
    return WaitForSingleObject(handles_->process.get(), 0) == WAIT_TIMEOUT;
}

bool LocalModelProcess::portOccupied(int port) {
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) throw ApiError(503, "无法检查本地模型端口");
    const auto listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listener == INVALID_SOCKET) {
        WSACleanup();
        throw ApiError(503, "无法检查本地模型端口");
    }
    const BOOL exclusive = TRUE;
    const auto configured = setsockopt(listener, SOL_SOCKET, SO_EXCLUSIVEADDRUSE,
                                      reinterpret_cast<const char *>(&exclusive), sizeof(exclusive));
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = htons(static_cast<unsigned short>(port));
    const auto occupied = bind(listener, reinterpret_cast<const sockaddr *>(&address), sizeof(address)) != 0;
    closesocket(listener);
    WSACleanup();
    if (configured != 0) throw ApiError(503, "无法检查本地模型端口");
    return occupied;
}
