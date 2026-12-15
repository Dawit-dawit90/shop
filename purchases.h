#ifndef PURCHASES_H
#define PURCHASES_H

#include <string>

class Database;

// Holds the information displayed for one purchase.
struct Purchase
{
    int id;
    int supplierId;
    int productId;
    std::string productName;
    int quantityPurchased;
    double unitCost;
    std::string purchaseDate;
};

// Opens the purchase submenu and handles purchase-management choices.
void managePurchases(Database &database);

#endif
