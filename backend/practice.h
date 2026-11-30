#pragma once

#include "common.h"
#include <cstdint>

JsonValue topicList();
JsonValue dashboard(Database &db);
JsonValue practiceSession(Database &db, std::int64_t sessionId);
JsonValue makePractice(Database &db);
void addPracticePreviews(Database &db, JsonValue &history);
void savePracticeReflection(Database &transaction, std::int64_t sessionId, int position,
                            const std::string &reflection);
JsonValue updatePractice(Database &db, std::int64_t sessionId, int position,
                         const std::string &action, const std::string &reflection);
void applyPracticeResults(Database &transaction);
