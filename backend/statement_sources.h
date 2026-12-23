#pragma once

#include "common.h"
#include "statement_mirrors.h"
#include <functional>
#include <string_view>
#include <vector>

struct StatementMirror {
    std::string source;
    std::function<MirrorResponse(const std::string &)> fetch;
    JsonValue (*parse)(std::string_view, std::int64_t, const std::string &, const std::string &);
};

struct MirrorSelection {
    JsonValue sections;
    JsonValue issues{Json::objectValue};
};

// A verified cache entry replaces only its own request, not higher priority sources.
MirrorSelection selectStatementMirror(const std::vector<StatementMirror> &mirrors, std::int64_t contest,
                                      const std::string &index, const std::string &title, const JsonValue &cached);
std::string mirrorIssueMessage(const std::string &source, const JsonValue &issue);
