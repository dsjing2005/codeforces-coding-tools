#include "statement_mirrors.h"
#include <windows.h>
#include <winhttp.h>
#include <chrono>
#include <memory>
#include <mutex>
#include <thread>

namespace {
struct Throttle {
    std::mutex mutex;
    std::chrono::steady_clock::time_point next;
};

MirrorResponse fetchPublic(Throttle &throttle, const std::string &key, const wchar_t *host,
                           const wchar_t *prefix, const wchar_t *suffix, const wchar_t *headers) {
    using namespace std::chrono;
    using Handle = std::unique_ptr<void, decltype(&WinHttpCloseHandle)>;
    if (key.empty() || key.size() > 32 || key.find_first_not_of(
            "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz") != std::string::npos) return {};
    auto &next = throttle.next;
    const std::lock_guard<std::mutex> guard(throttle.mutex);
    if (next > steady_clock::now() + seconds(2)) return {{}, 0, true};
    std::this_thread::sleep_until(next);
    next = steady_clock::now() + seconds(2);
    Handle session(WinHttpOpen(L"Codeforces-Practice-Guide/0.1", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                               nullptr, nullptr, 0), WinHttpCloseHandle);
    if (!session || !WinHttpSetTimeouts(session.get(), 3000, 4000, 4000, 6000)) return {};
    Handle connection(WinHttpConnect(session.get(), host, INTERNET_DEFAULT_HTTPS_PORT, 0),
                      WinHttpCloseHandle);
    if (!connection) return {};
    const auto path = prefix + std::wstring(key.begin(), key.end()) + suffix;
    Handle request(WinHttpOpenRequest(connection.get(), L"GET", path.c_str(), nullptr, nullptr, nullptr,
                                      WINHTTP_FLAG_SECURE), WinHttpCloseHandle);
    DWORD disabled = WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_AUTHENTICATION;
    if (!request || !WinHttpSetOption(request.get(), WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled)) ||
        !WinHttpSendRequest(request.get(), headers, static_cast<DWORD>(-1), nullptr, 0, 0, 0) ||
        !WinHttpReceiveResponse(request.get(), nullptr)) return {};
    DWORD status = 0, length = sizeof(status);
    if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                             nullptr, &status, &length, nullptr)) return {};
    if (status == 429 || status == 403) next = steady_clock::now() + minutes(2);
    if (status != 200) return {{}, static_cast<int>(status)};
    std::string page;
    char buffer[16384];
    const auto deadline = steady_clock::now() + seconds(6);
    while (steady_clock::now() < deadline) {
        DWORD count = 0;
        if (!WinHttpReadData(request.get(), buffer, sizeof(buffer), &count)) return {};
        if (!count) return {std::move(page), 200};
        if (page.size() + count > 2 * 1024 * 1024) return {};
        page.append(buffer, count);
    }
    return {};
}
}  // namespace

MirrorResponse fetchLuoguPage(const std::string &key) {
    static Throttle throttle;
    return fetchPublic(throttle, key, L"www.luogu.com.cn", L"/problem/CF", L"", L"Accept: text/html");
}

MirrorResponse fetchCfdbDocument(const std::string &key) {
    // Pin the reviewed statement format. No branch tracking, redirects or GitHub credentials.
    static Throttle throttle;
    return fetchPublic(throttle, key, L"api.github.com",
        L"/repos/xyt-dev/cfdb/contents/statements/v2/documents/",
        L".json?ref=d75552885f02a36acc0fe5d44d04f716d62a74f8", L"Accept: application/vnd.github.raw+json");
}
