#pragma once

#include <memory>

class LocalModelProcess {
public:
    explicit LocalModelProcess(int port);
    ~LocalModelProcess();
    bool running() const;
    static bool portOccupied(int port);

private:
    struct Handles;
    std::unique_ptr<Handles> handles_;
};
