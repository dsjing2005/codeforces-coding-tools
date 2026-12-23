#include "luogu.h"
#include <windows.h>
#include <winhttp.h>
#include <chrono>
#include <memory>
#include <mutex>
#include <thread>

std::string fetchLuoguPage(const std::string &key) {
    using namespace std::chrono;
    using Handle = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;
    if (key.empty() || key.size() > 32 || key.find_first_not_of(
            "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz") != std::string::npos) return {};
    static std::mutex lock;
    static steady_clock::time_point next;
    const std::lock_guard<std::mutex> guard(lock);
    if (next > steady_clock::now() + seconds(2)) return {};
    std::this_thread::sleep_until(next);
    next = steady_clock::now() + seconds(2);
    Handle session(WinHttpOpen(L"Codeforces-Practice-Guide/0.1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                               nullptr, nullptr, 0), WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 3000, 4000, 4000, 6000)) return {};
    Handle connection(WinHttpConnect(session.get(), L"www.luogu.com.cn", INTERNET_DEFAULT_HTTPS_PORT, 0),
                      WinHttpCloseHandle);
    if (!connection) return {};
    const auto path = L"/problem/CF" + std::wstring(key.begin(), key.end());
    Handle request(WinHttpOpenRequest(connection.get(), L"GET", path.c_str(), nullptr, nullptr, nullptr,
                                      WINHTTP_FLAG_SECURE), WinHttpCloseHandle);
    DWORD disabled = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION;
    if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled)) ||
        !WinHttpSendRequest(request.get(), nullptr, 0, nullptr, 0, 0, 0) ||
        !WinHttpReceiveResponse(request.get(), nullptr)) return {};
    DWORD status = 0, length = sizeof(status);
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                             nullptr, &status, &length, nullptr)) return {};
    if (status == 429 || status == 403) next = steady_clock::now() + minutes(2);
    if (status != 200) return {};
    std::string page;
    char buffer[16384];
    const auto deadline = steady_clock::now() + seconds(6);
    while (steady_clock::now() < deadline) {
        DWORD count = 0;
        if (!WinHttpReadData(request.get(), buffer, sizeof(buffer), &count)) return {};
        if (!count) return page;
        if (page.size() + count > 2 * 1024 * 1024) return {};
        page.append(buffer, count);
    }
    return {};
}
