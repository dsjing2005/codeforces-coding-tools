#pragma once

#include "common.h"
#include <cstdint>

class StatementService;

namespace review {
JsonValue status(Database &db, StatementService &statements, std::int64_t session, int position,
                 const std::string &pendingAttempt = {});
JsonValue reviewSource(Database &db, std::int64_t session, int position, std::int64_t submission);
}  // namespace review
