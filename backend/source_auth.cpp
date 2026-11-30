#include "source_auth.h"

#include <chrono>
#include <map>
#include <regex>
#include <drogon/utils/Utilities.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <windows.h>
#include <wincrypt.h>

namespace {

std::string protect(const std::string &data, bool encrypt) {
    DATA_BLOB input{static_cast<DWORD>(data.size()),
                    reinterpret_cast<BYTE *>(const_cast<char *>(data.data()))};
    DATA_BLOB output{};
    const bool success = encrypt
        ? CryptProtectData(&input, L"CF Guide", nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)
        : CryptUnprotectData(&input, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output);
    if (!success) {
        throw ApiError(503, "本机凭据加解密失败，请重新授权源码同步");
    }
    std::string result(reinterpret_cast<char *>(output.pbData), output.cbData);
    SecureZeroMemory(output.pbData, output.cbData);
    LocalFree(output.pbData);
    return result;
}

std::string hex(const unsigned char *data, std::size_t count) {
    static constexpr char digits[] = "0123456789abcdef";
    std::string result;
    result.reserve(count * 2);
    for (std::size_t i = 0; i < count; ++i) {
        result += digits[data[i] >> 4];
        result += digits[data[i] & 15];
    }
    return result;
}

}  // namespace

bool sourceAuthorizationConfigured(Database &db) {
    return !db.execSqlSync("SELECT profile_id FROM source_authorizations WHERE profile_id=1").empty();
}

void authorizeSources(Database &db, const SourceCredentials &credentials) {
    static const std::regex token("[A-Za-z0-9_-]{1,256}");
    if (!std::regex_match(credentials.key, token) || !std::regex_match(credentials.secret, token)) {
        throw ApiError(400, "请输入 Codeforces API Key 和 Secret");
    }
    JsonValue value(Json::objectValue);
    value["key"] = credentials.key;
    value["secret"] = credentials.secret;
    const auto encrypted = drogon::utils::base64Encode(protect(encodeJson(value), true));
    const auto result = db.execSqlSync(R"(
        INSERT INTO source_authorizations(profile_id,encrypted_credentials)
        SELECT id,$1 FROM profiles WHERE id=1
        ON CONFLICT (profile_id) DO UPDATE SET encrypted_credentials=excluded.encrypted_credentials
        RETURNING profile_id
    )", encrypted);
    if (result.empty()) {
        throw ApiError(409, "先绑定自己的 Codeforces handle，再授权源码同步");
    }
}

SourceCredentials sourceCredentials(Database &db) {
    const auto rows = db.execSqlSync("SELECT encrypted_credentials FROM source_authorizations WHERE profile_id=1");
    if (rows.empty()) return {};
    const auto text = drogon::utils::base64Decode(rows[0][0].as<std::string>());
    const auto value = decodeJson(protect(text, false));
    return {value["key"].asString(), value["secret"].asString()};
}

std::string signedSourceRequest(const std::string &path, const SourceCredentials &credentials) {
    const auto query = path.find('?');
    std::map<std::string, std::string> parameters;
    for (auto start = query + 1; start < path.size();) {
        const auto end = path.find('&', start);
        const auto equal = path.find('=', start);
        parameters.emplace(path.substr(start, equal - start), path.substr(equal + 1, end - equal - 1));
        if (end == std::string::npos) break;
        start = end + 1;
    }
    using namespace std::chrono;
    parameters["time"] = std::to_string(duration_cast<seconds>(system_clock::now().time_since_epoch()).count());
    parameters["apiKey"] = credentials.key;
    parameters["includeSources"] = "true";
    std::string sorted;
    for (const auto &[name, value] : parameters) {
        if (!sorted.empty()) sorted += '&';
        sorted += name + "=" + value;
    }
    unsigned char nonce[3];
    if (RAND_bytes(nonce, sizeof(nonce)) != 1) {
        throw std::runtime_error("无法生成 Codeforces 请求签名");
    }
    const auto prefix = hex(nonce, sizeof(nonce));
    const auto method = path.substr(0, query);
    const auto payload = prefix + "/" + method + "?" + sorted + "#" + credentials.secret;
    unsigned char digest[SHA512_DIGEST_LENGTH];
    SHA512(reinterpret_cast<const unsigned char *>(payload.data()), payload.size(), digest);
    return method + "?" + sorted + "&apiSig=" + prefix + hex(digest, sizeof(digest));
}
