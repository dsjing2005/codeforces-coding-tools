#pragma once

#include <string>

struct MirrorResponse {
    std::string body;
    int http = 0;
    bool cooling = false;
};

// A public Codeforces problem key, e.g. 108B. No account or model credentials.
MirrorResponse fetchLuoguPage(const std::string &key);
MirrorResponse fetchCfdbDocument(const std::string &key);
