#pragma once

#include "common.h"

JsonValue dashboard(Database &db, bool includeHistory, bool includeCoverage);
struct RecordFilters {
    std::string query, day, status, topic, sort, source;
};
JsonValue recordPage(Database &db, const std::string &type, int page, const RecordFilters &filters);
