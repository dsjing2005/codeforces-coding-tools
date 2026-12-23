#pragma once

#include "common.h"

struct ReviewPrompt {
    std::string instructions;
    std::string material;
    JsonValue schema;

    std::string jsonInstructions() const;
};

// Shared OpenAI-compatible reply envelope. Domain validation happens afterwards.
JsonValue parseCompletion(const std::shared_ptr<JsonValue> &reply, JsonValue *metrics = nullptr);
