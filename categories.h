#ifndef CATEGORIES_H
#define CATEGORIES_H

#include <string>

class Database;

// Holds the information displayed for one category.
struct Category
{
    int id;
    std::string name;
};

// Opens the category submenu and handles category-management choices.
void manageCategories(Database &database);

#endif
