#ifndef SALES_H
#define SALES_H

#include <string>

class Database;

// Holds the information displayed for one sale.
struct Sale
{
    int id;
    int productId;
    std::string productName;
    int quantitySold;
    double unitSellingPrice;
    std::string saleDate;
    double totalAmount;
};

// Opens the sales submenu and handles sales-management choices.
void manageSales(Database &database);

#endif
