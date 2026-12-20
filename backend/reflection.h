#pragma once

#include <string>
#include <vector>

namespace practice {

struct WeakPoint {
    std::string topic;
    std::string skill;
};

std::vector<WeakPoint> weakPoints(const std::string &reflection);
struct ReportPoints {
    std::vector<WeakPoint> mentioned;
    std::vector<WeakPoint> excluded;
    std::vector<WeakPoint> difficulties;
};
ReportPoints reportPoints(const std::string &text);

}  // namespace practice
