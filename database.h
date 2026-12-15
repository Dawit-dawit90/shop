
#ifndef DATABASE_H
#define DATABASE_H

#include "categories.h"
#include "products.h"
#include "purchases.h"
#include "sales.h"
#include "suppliers.h"

#include <pqxx/pqxx>
#include <memory>
#include <string>
#include <vector>

class Database
{
private:
    std::unique_ptr<pqxx::connection> conn;

public:
    Database();

    pqxx::connection& getConnection();
    bool isConnected() const;

    std::vector<Category> getCategories();
    bool findCategory(int categoryId, Category &category);
    int addCategory(const std::string &name);
    bool updateCategory(int categoryId, const std::string &name);
    bool deleteCategory(int categoryId);

    std::vector<Product> getProducts();
    bool findProduct(int productId, Product &product);
    int addProduct(const Product &product);
    bool updateProduct(const Product &product);
    bool deleteProduct(int productId);

    std::vector<Supplier> getSuppliers();
    bool findSupplier(int supplierId, Supplier &supplier);
    int addSupplier(const Supplier &supplier);
    bool updateSupplier(const Supplier &supplier);
    bool deleteSupplier(int supplierId);

    std::vector<Purchase> getPurchases();
    bool findPurchase(int purchaseId, Purchase &purchase);
    int recordPurchase(const Purchase &purchase);

    std::vector<Sale> getSales();
    bool findSale(int saleId, Sale &sale);
    int recordSale(Sale &sale);
    std::vector<Sale> getSalesForDate(const std::string &date);
    std::vector<Sale> getSalesForMonth(const std::string &month);

    std::vector<Product> getLowStockProducts();
};

#endif
