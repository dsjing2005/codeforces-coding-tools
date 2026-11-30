#pragma once

#include "common.h"

struct SourceCredentials {
    std::string key;
    std::string secret;
};

bool sourceAuthorizationConfigured(Database &db);
void authorizeSources(Database &db, const SourceCredentials &credentials);
SourceCredentials sourceCredentials(Database &db);
std::string signedSourceRequest(const std::string &path, const SourceCredentials &credentials);
