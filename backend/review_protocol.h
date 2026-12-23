#pragma once

#include "model_message.h"
#include "submission_evidence.h"

namespace review {

// The same immutable snapshot drives prompt construction and response validation.
// Only input is persisted. Complete source versions stay in the worker.
struct Material {
    JsonValue input;
    std::vector<SubmissionVersion> versions;
    bool cloud;
};

ReviewPrompt makePrompt(const Material &material);
JsonValue validate(const JsonValue &response, const Material &material);

}  // namespace review
