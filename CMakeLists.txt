cmake_minimum_required(VERSION 3.20)
project(CodeforcesPracticeGuide LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
find_package(Drogon CONFIG REQUIRED)

add_executable(cf_guide
    backend/main.cpp
    backend/practice.cpp
    backend/reflection.cpp
    backend/recommend.cpp
    backend/sync.cpp
)
target_link_libraries(cf_guide PRIVATE Drogon::Drogon)
if(MSVC)
    target_compile_definitions(cf_guide PRIVATE NOMINMAX)
    target_compile_options(cf_guide PRIVATE /utf-8 /W4)
endif()
