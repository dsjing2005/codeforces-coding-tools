#pragma once

#include "common.h"
#include <windows.h>
#include <wincrypt.h>

inline std::string protectCredential(const std::string &data, bool encrypt, const char *error) {
    DATA_BLOB input{static_cast<DWORD>(data.size()),
                    reinterpret_cast<BYTE *>(const_cast<char *>(data.data()))};
    DATA_BLOB output{};
    const bool success = encrypt
        ? CryptProtectData(&input, L"CF Guide", nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)
        : CryptUnprotectData(&input, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output);
    if (!success) {
        throw ApiError(503, error);
    }
    std::string result(reinterpret_cast<char *>(output.pbData), output.cbData);
    SecureZeroMemory(output.pbData, output.cbData);
    LocalFree(output.pbData);
    return result;
}
