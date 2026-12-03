cmake_minimum_required(VERSION 3.20)
project(shiori VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

find_package(PkgConfig REQUIRED)
pkg_check_modules(GTK4 REQUIRED IMPORTED_TARGET gtk4)
pkg_check_modules(WEBKIT REQUIRED IMPORTED_TARGET webkitgtk-6.0)

add_executable(shiori src/main.cpp src/app.cpp)
target_link_libraries(shiori PRIVATE PkgConfig::GTK4 PkgConfig::WEBKIT)
target_compile_options(shiori PRIVATE
  -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion
  -Wformat=2 -Wundef -Wdouble-promotion -Woverloaded-virtual)
target_compile_definitions(shiori PRIVATE _GLIBCXX_ASSERTIONS)
