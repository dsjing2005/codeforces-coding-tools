#pragma once

#include "review_protocol.h"

namespace review {
JsonValue itemContext(Database &db, std::int64_t session, int position);
JsonValue currentSubmissions(Database &db, std::int64_t problemId);
Material gather(Database &db, std::int64_t session, int position, const JsonValue &item,
                const JsonValue &statement, bool cloud);
}  // namespace review
