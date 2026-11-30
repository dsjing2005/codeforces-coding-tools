#pragma once

#include "common.h"
#include <string_view>

JsonValue parseProblemStatement(std::string_view html);
