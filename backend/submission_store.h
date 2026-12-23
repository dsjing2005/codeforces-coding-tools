#pragma once

#include "common.h"

class CodeforcesClient;
struct SourceCredentials;

void syncSubmissions(Database &db, CodeforcesClient &client, const std::string &handle,
                     const SourceCredentials *credentials = nullptr, bool retryMissingSources = false);
