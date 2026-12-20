#pragma once

#include "common.h"

JsonValue dashboard(Database &db, bool includeHistory, bool includeCoverage);
JsonValue recordPage(Database &db, const std::string &type, int page, const std::string &query,
                     const std::string &day, const std::string &status,
                     const std::string &topic, const std::string &sort);
