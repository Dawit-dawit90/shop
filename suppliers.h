#ifndef SUPPLIERS_H
#define SUPPLIERS_H

#include <string>

class Database;

// Supplier's main record contains its ID and name.
struct Supplier
{
    int id;
    std::string name;
    std::string phoneNumber;
    std::string address;
};

// Opens the supplier submenu and handles supplier-management choices.
void manageSuppliers(Database &database);

#endif
