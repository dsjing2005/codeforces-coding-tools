#pragma once

#include "common.h"

JsonValue practiceCoverage(Database &db);
JsonValue makePractice(Database &db);
void addPracticePreviews(Database &db, JsonValue &history);
