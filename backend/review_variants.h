#pragma once

#include "common.h"

namespace review_variants {

void preparePrompt(JsonValue &material, JsonValue &schema, std::string &rules);
void resolve(JsonValue &decision, const JsonValue &response, const JsonValue &options);

}  // namespace review_variants
