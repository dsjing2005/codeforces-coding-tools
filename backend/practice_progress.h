#pragma once

#include "common.h"
#include <cstdint>
#include <optional>

// Serialize practice mutations with submission imports inside the caller's transaction.
void lockPracticeProfile(Database &transaction);
JsonValue practiceSession(Database &db, std::int64_t sessionId);
void savePracticeReflection(Database &transaction, std::int64_t sessionId, int position,
                            const std::string &reflection);
JsonValue updatePractice(Database &db, std::int64_t sessionId, int position,
                         const std::string &action, const std::string &reflection,
                         std::optional<bool> expectLast);
void applyPracticeResults(Database &transaction);
