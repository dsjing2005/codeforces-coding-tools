cmake_minimum_required(VERSION 3.20)
project(CodeforcesPracticeGuide LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
find_package(Drogon CONFIG REQUIRED)
find_package(OpenSSL REQUIRED)

# Pure model protocol and evidence rules. No database connection or model server is needed.
add_library(review_logic STATIC
    backend/assist_protocol.cpp
    backend/model_message.cpp
    backend/review_citations.cpp
    backend/review_protocol.cpp
    backend/review_statement.cpp
    backend/review_variants.cpp
    backend/submission_evidence.cpp
)
target_include_directories(review_logic PUBLIC backend)
target_link_libraries(review_logic PUBLIC Drogon::Drogon)
if(MSVC)
    target_compile_definitions(review_logic PRIVATE NOMINMAX)
    target_compile_options(review_logic PRIVATE /utf-8 /W4)
endif()

# The application and offline tests link the same database-free selection rules.
add_library(recommend_logic STATIC
    backend/recommend.cpp
    backend/focus_plan.cpp
    backend/reflection.cpp
)
target_include_directories(recommend_logic PUBLIC backend)
if(MSVC)
    target_compile_options(recommend_logic PRIVATE /utf-8 /W4)
endif()

add_executable(cf_guide
    backend/main.cpp
    backend/dashboard.cpp
    backend/analysis.cpp
    backend/assist.cpp
    backend/review_material.cpp
    backend/review_status.cpp
    backend/review_model.cpp
    backend/local_model_process.cpp
    backend/problem_statement.cpp
    backend/statement_mirrors.cpp
    backend/statement_sources.cpp
    backend/cfdb_statement.cpp
    backend/statement_service.cpp
    backend/source_auth.cpp
    backend/practice.cpp
    backend/practice_progress.cpp
    backend/planning.cpp
    backend/codeforces_client.cpp
    backend/submission_import.cpp
    backend/submission_store.cpp
    backend/sync.cpp
)
target_link_libraries(cf_guide PRIVATE review_logic recommend_logic OpenSSL::Crypto)
if(MSVC)
    target_link_libraries(cf_guide PRIVATE crypt32 ws2_32 winhttp)
    target_compile_definitions(cf_guide PRIVATE NOMINMAX)
    target_compile_options(cf_guide PRIVATE /utf-8 /W4)
endif()

option(BUILD_TESTING "Enable offline tests" ON)
if(BUILD_TESTING)
    enable_testing()
    add_executable(review_tests EXCLUDE_FROM_ALL tests/review_test.cpp)
    target_link_libraries(review_tests PRIVATE review_logic)
    target_compile_options(review_tests PRIVATE /utf-8 /W4)
    add_test(NAME review_protocol COMMAND review_tests)
    add_executable(recommend_tests EXCLUDE_FROM_ALL tests/recommend_test.cpp)
    target_link_libraries(recommend_tests PRIVATE recommend_logic)
    target_compile_options(recommend_tests PRIVATE /utf-8 /W4)
    add_test(NAME recommendation_rules COMMAND recommend_tests)
    add_executable(statement_tests EXCLUDE_FROM_ALL tests/statement_test.cpp backend/problem_statement.cpp
        backend/statement_mirrors.cpp backend/statement_sources.cpp backend/cfdb_statement.cpp)
    target_include_directories(statement_tests PRIVATE backend)
    target_link_libraries(statement_tests PRIVATE Drogon::Drogon winhttp)
    target_compile_definitions(statement_tests PRIVATE NOMINMAX)
    target_compile_options(statement_tests PRIVATE /utf-8 /W4)
    add_test(NAME statement_sources COMMAND statement_tests)
    add_executable(submission_tests EXCLUDE_FROM_ALL tests/submission_test.cpp backend/submission_import.cpp)
    target_include_directories(submission_tests PRIVATE backend)
    target_link_libraries(submission_tests PRIVATE Drogon::Drogon)
    target_compile_definitions(submission_tests PRIVATE NOMINMAX)
    target_compile_options(submission_tests PRIVATE /utf-8 /W4)
    add_test(NAME submission_import COMMAND submission_tests)
endif()
