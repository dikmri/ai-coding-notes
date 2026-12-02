cmake_minimum_required(VERSION 3.20)
project(sumi VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(PkgConfig REQUIRED)
pkg_check_modules(GTK4 REQUIRED IMPORTED_TARGET gtk4)

set(SUMI_WARNINGS
    -Wall
    -Wextra
    -Wpedantic
    -Wshadow
    -Wconversion
    -Wsign-conversion
    -Wformat=2
    -Wundef
    -Wdouble-promotion
    -Woverloaded-virtual)

add_library(sumi_core STATIC src/note_store.cpp)
target_include_directories(sumi_core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_compile_features(sumi_core PUBLIC cxx_std_20)
target_compile_options(sumi_core PRIVATE ${SUMI_WARNINGS})
target_compile_definitions(sumi_core PUBLIC _GLIBCXX_ASSERTIONS)

add_executable(sumi src/main.cpp src/app.cpp)
target_link_libraries(sumi PRIVATE sumi_core PkgConfig::GTK4)
target_compile_options(sumi PRIVATE ${SUMI_WARNINGS})
target_compile_definitions(sumi PRIVATE _GLIBCXX_ASSERTIONS)

enable_testing()

add_executable(sumi_tests tests/note_store_test.cpp)
target_link_libraries(sumi_tests PRIVATE sumi_core)
target_compile_options(sumi_tests PRIVATE ${SUMI_WARNINGS})

add_executable(sumi_fuzz tests/fuzz_store.cpp)
target_link_libraries(sumi_fuzz PRIVATE sumi_core)
target_compile_options(sumi_fuzz PRIVATE ${SUMI_WARNINGS})

add_executable(sumi_bench tools/bench_store.cpp)
target_link_libraries(sumi_bench PRIVATE sumi_core)
target_compile_options(sumi_bench PRIVATE ${SUMI_WARNINGS})

add_test(NAME note_store COMMAND sumi_tests)
add_test(NAME fuzz_store COMMAND sumi_fuzz)
