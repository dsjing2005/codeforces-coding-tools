#pragma once

#include "common.h"
#include <cstdint>

JsonValue topicList();
JsonValue dashboard(Database &db);
JsonValue practiceSession(Database &db, std::int64_t sessionId);
JsonValue makePractice(Database &db);
JsonValue updatePractice(Database &db, std::int64_t sessionId, int position,
                         const std::string &action, const std::string &reflection);
void applyPracticeResults(Database &transaction);
