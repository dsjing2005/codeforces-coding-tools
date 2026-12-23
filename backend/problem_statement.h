#pragma once

#include "common.h"
#include <string_view>

JsonValue parseProblemStatement(std::string_view html);
JsonValue parseLuoguStatement(std::string_view html, std::int64_t contest,
                              const std::string &index, const std::string &title);
