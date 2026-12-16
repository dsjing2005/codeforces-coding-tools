cmake_minimum_required(VERSION 3.20)
project(CodeforcesPracticeGuide LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
find_package(Drogon CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)

add_executable(cf_guide
    backend/main.cpp
    backend/analysis.cpp
    backend/assist.cpp
    backend/review_model.cpp
    backend/local_model_process.cpp
    backend/problem_statement.cpp
    backend/source_auth.cpp
    backend/submission_evidence.cpp
    backend/practice.cpp
    backend/reflection.cpp
    backend/recommend.cpp
    backend/sync.cpp
)
target_link_libraries(cf_guide PRIVATE Drogon::Drogon OpenSSL::Crypto)
option(CF_SOLVER_8192 "Offline Solver output budget experiment" OFF)
option(CF_SOLVER_TRACE "Offline Solver truncation diagnostics" OFF)
option(CF_SOLVER_COMPACT "Offline concise Solver prompt" OFF)
option(CF_SOLVER_THINKING "Offline Solver reasoning experiment" OFF)
option(CF_THINKING_PROBE "Limit reasoning for offline development cases" OFF)
if(CF_SOLVER_THINKING)
    if(CF_SOLVER_8192 OR CF_SOLVER_TRACE OR CF_SOLVER_COMPACT)
        message(FATAL_ERROR "Thinking requires the original prompt and 4096 budget")
    endif()
    target_compile_definitions(cf_guide PRIVATE CF_SOLVER_THINKING)
    if(CF_THINKING_PROBE)
        target_compile_definitions(cf_guide PRIVATE CF_THINKING_PROBE)
    endif()
endif()
if(CF_SOLVER_TRACE OR CF_SOLVER_COMPACT)
    target_compile_definitions(cf_guide PRIVATE CF_SOLVER_TRACE)
endif()
if(CF_SOLVER_COMPACT)
    target_compile_definitions(cf_guide PRIVATE CF_SOLVER_COMPACT)
endif()
if(CF_SOLVER_8192)
    target_compile_definitions(cf_guide PRIVATE CF_SOLVER_8192)
endif()
if(MSVC)
    target_link_libraries(cf_guide PRIVATE crypt32 ws2_32)
    target_compile_definitions(cf_guide PRIVATE NOMINMAX)
    target_compile_options(cf_guide PRIVATE /utf-8 /W4)
endif()
