#pragma once

#include "common.h"

namespace review {
// Build the same statement snapshot for the model and the saved review.
JsonValue statementExcerpt(const JsonValue &statement, bool cloud);
}  // namespace review
