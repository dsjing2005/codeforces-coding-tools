#pragma once

#include "model_message.h"

namespace assist {

bool validText(const JsonValue &value, std::size_t limit, bool optional = false);
ReviewPrompt makePrompt(const JsonValue &sections, int level, const std::string &progress);
void validate(const JsonValue &output, const JsonValue &schema, int level);

}  // namespace assist
