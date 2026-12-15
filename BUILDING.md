# Building the Shop Management System

## Requirements

- MSYS2 UCRT64 terminal
- GCC with C++20 support
- libpqxx 8.0.2 and PostgreSQL client libraries installed in UCRT64
- `DATABASE_URL` set in the Windows user environment before starting VS Code

The program reads the Neon connection string from `DATABASE_URL`. It is not
stored in the source files. Do not paste the connection string into source code
or share it in screenshots or error reports.

## Build

Open the project folder in the MSYS2 UCRT64 terminal and run:

```bash
g++ -std=c++20 -Wall -Wextra -pedantic \
  main.cpp database.cpp categories.cpp products.cpp suppliers.cpp \
  purchases.cpp sales.cpp reports.cpp \
  $(pkg-config --cflags libpqxx) \
  $(pkg-config --libs libpqxx libpq) \
  -o ShopManagement.exe
```

`db_test.cpp` has its own `main()` and is a separate connection-test program;
do not include it when building the management application.

## Run

```bash
./ShopManagement.exe
```

The program attempts to connect when it starts. If `DATABASE_URL` is missing or
the connection fails, it displays an error and exits without printing the
connection string.
