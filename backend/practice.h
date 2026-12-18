#pragma once

#include "common.h"
#include <cstdint>
#include <optional>

JsonValue topicList();
JsonValue practiceCoverage(Database &db);
JsonValue practiceSession(Database &db, std::int64_t sessionId);
JsonValue makePractice(Database &db);
void addPracticePreviews(Database &db, JsonValue &history);
void savePracticeReflection(Database &transaction, std::int64_t sessionId, int position,
                            const std::string &reflection);
JsonValue updatePractice(Database &db, std::int64_t sessionId, int position,
                         const std::string &action, const std::string &reflection,
                         std::optional<bool> expectLast);
void applyPracticeResults(Database &transaction);
