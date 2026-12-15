#ifndef PRODUCTS_H
#define PRODUCTS_H

#include <string>

class Database;

// Holds the information displayed for one product.
struct Product
{
    int id;
    std::string name;
    std::string category;
    std::string unit;
    double sellingPrice;
    int stockQuantity;
    int reorderLevel;
};

// Opens the product submenu and handles product-management choices.
void manageProducts(Database &database);

#endif
