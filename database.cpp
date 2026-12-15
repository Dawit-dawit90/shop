#include "database.h"

#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>

namespace
{
    const std::string productSelect =
        "SELECT p.product_id, p.product_name, "
        "COALESCE(c.category_name, 'Uncategorized'), p.unit, "
        "p.selling_price, p.stock_quantity, p.reorder_level "
        "FROM products AS p "
        "LEFT JOIN categories AS c ON c.category_id = p.category_id";

    const std::string purchaseSelect =
        "SELECT p.purchase_id, p.supplier_id, pi.product_id, "
        "pr.product_name, pi.quantity, pi.unit_cost, p.purchase_date::text "
        "FROM purchases AS p "
        "JOIN purchase_items AS pi ON pi.purchase_id = p.purchase_id "
        "JOIN products AS pr ON pr.product_id = pi.product_id";

    const std::string saleSelect =
        "SELECT s.sale_id, si.product_id, pr.product_name, si.quantity, "
        "si.unit_price, s.sale_date::text, "
        "(si.quantity * si.unit_price) AS total_amount "
        "FROM sales AS s "
        "JOIN sale_items AS si ON si.sale_id = s.sale_id "
        "JOIN products AS pr ON pr.product_id = si.product_id";

    Product readProduct(const pqxx::row_ref &row)
    {
        Product product;
        product.id = row[0].as<int>();
        product.name = row[1].as<std::string>();
        product.category = row[2].as<std::string>();
        product.unit = row[3].as<std::string>();
        product.sellingPrice = row[4].as<double>();
        product.stockQuantity = row[5].as<int>();
        product.reorderLevel = row[6].as<int>();
        return product;
    }

    Supplier readSupplier(const pqxx::row_ref &row)
    {
        Supplier supplier;
        supplier.id = row[0].as<int>();
        supplier.name = row[1].as<std::string>();
        supplier.phoneNumber = row[2].as<std::string>();
        supplier.address = row[3].as<std::string>();
        return supplier;
    }

    Purchase readPurchase(const pqxx::row_ref &row)
    {
        Purchase purchase;
        purchase.id = row[0].as<int>();
        purchase.supplierId = row[1].as<int>();
        purchase.productId = row[2].as<int>();
        purchase.productName = row[3].as<std::string>();
        purchase.quantityPurchased = row[4].as<int>();
        purchase.unitCost = row[5].as<double>();
        purchase.purchaseDate = row[6].as<std::string>();
        return purchase;
    }

    Sale readSale(const pqxx::row_ref &row)
    {
        Sale sale;
        sale.id = row[0].as<int>();
        sale.productId = row[1].as<int>();
        sale.productName = row[2].as<std::string>();
        sale.quantitySold = row[3].as<int>();
        sale.unitSellingPrice = row[4].as<double>();
        sale.saleDate = row[5].as<std::string>();
        sale.totalAmount = row[6].as<double>();
        return sale;
    }

    bool findCategoryId(pqxx::transaction_base &transaction,
                        const std::string &categoryName,
                        int &categoryId)
    {
        pqxx::result result = transaction.exec(
            "SELECT category_id FROM categories WHERE category_name = $1",
            pqxx::params{categoryName});

        if (!result.empty())
        {
            categoryId = result[0][0].as<int>();
            return true;
        }

        if (categoryName == "Uncategorized")
        {
            return false;
        }

        throw std::runtime_error(
            "Category \"" + categoryName + "\" was not found. Add it first.");
    }

    void checkProductName(const std::string &enteredName,
                          const std::string &databaseName,
                          int productId)
    {
        if (enteredName != databaseName)
        {
            throw std::runtime_error(
                "Product name does not match product ID " +
                std::to_string(productId) + ". The database name is \"" +
                databaseName + "\".");
        }
    }
}

Database::Database()
{
    const char *connectionString = std::getenv("DATABASE_URL");

    if (connectionString == nullptr || connectionString[0] == '\0')
    {
        throw std::runtime_error(
            "DATABASE_URL environment variable is not set.");
    }

    conn = std::make_unique<pqxx::connection>(connectionString);

    if (!conn->is_open())
    {
        throw std::runtime_error("Could not open the PostgreSQL connection.");
    }

    std::cout << "Connected to Neon PostgreSQL successfully!\n";
}

pqxx::connection &Database::getConnection()
{
    return *conn;
}

bool Database::isConnected() const
{
    return conn && conn->is_open();
}

std::vector<Category> Database::getCategories()
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        "SELECT category_id, category_name "
        "FROM categories ORDER BY category_name");

    std::vector<Category> categories;
    for (const pqxx::row_ref row : rows)
    {
        categories.push_back({row[0].as<int>(), row[1].as<std::string>()});
    }

    transaction.commit();
    return categories;
}

bool Database::findCategory(int categoryId, Category &category)
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        "SELECT category_id, category_name FROM categories "
        "WHERE category_id = $1",
        pqxx::params{categoryId});

    if (rows.empty())
    {
        transaction.commit();
        return false;
    }

    category.id = rows[0][0].as<int>();
    category.name = rows[0][1].as<std::string>();
    transaction.commit();
    return true;
}

int Database::addCategory(const std::string &name)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "INSERT INTO categories (category_name) VALUES ($1) "
        "RETURNING category_id",
        pqxx::params{name});
    int categoryId = result[0][0].as<int>();
    transaction.commit();
    return categoryId;
}

bool Database::updateCategory(int categoryId, const std::string &name)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "UPDATE categories SET category_name = $1 "
        "WHERE category_id = $2 RETURNING category_id",
        pqxx::params{name, categoryId});
    transaction.commit();
    return !result.empty();
}

bool Database::deleteCategory(int categoryId)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "DELETE FROM categories WHERE category_id = $1 "
        "RETURNING category_id",
        pqxx::params{categoryId});
    transaction.commit();
    return !result.empty();
}

std::vector<Product> Database::getProducts()
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        productSelect + " ORDER BY p.product_id");

    std::vector<Product> products;
    for (const pqxx::row_ref row : rows)
    {
        products.push_back(readProduct(row));
    }

    transaction.commit();
    return products;
}

bool Database::findProduct(int productId, Product &product)
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        productSelect + " WHERE p.product_id = $1",
        pqxx::params{productId});

    if (rows.empty())
    {
        transaction.commit();
        return false;
    }

    product = readProduct(rows[0]);
    transaction.commit();
    return true;
}

int Database::addProduct(const Product &product)
{
    pqxx::work transaction(*conn);
    int categoryId = 0;
    bool hasCategory = findCategoryId(transaction, product.category, categoryId);
    pqxx::result result;

    if (!hasCategory)
    {
        result = transaction.exec(
            "INSERT INTO products "
            "(product_name, category_id, unit, selling_price, "
            "stock_quantity, reorder_level) "
            "VALUES ($1, NULL, $2, $3, $4, $5) RETURNING product_id",
            pqxx::params{product.name, product.unit, product.sellingPrice,
                         product.stockQuantity, product.reorderLevel});
    }
    else
    {
        result = transaction.exec(
            "INSERT INTO products "
            "(product_name, category_id, unit, selling_price, "
            "stock_quantity, reorder_level) "
            "VALUES ($1, $2, $3, $4, $5, $6) RETURNING product_id",
            pqxx::params{product.name, categoryId, product.unit,
                         product.sellingPrice, product.stockQuantity,
                         product.reorderLevel});
    }

    int productId = result[0][0].as<int>();
    transaction.commit();
    return productId;
}

bool Database::updateProduct(const Product &product)
{
    pqxx::work transaction(*conn);
    int categoryId = 0;
    bool hasCategory = findCategoryId(transaction, product.category, categoryId);
    pqxx::result result;

    if (!hasCategory)
    {
        result = transaction.exec(
            "UPDATE products SET product_name = $1, category_id = NULL, "
            "unit = $2, selling_price = $3, stock_quantity = $4, "
            "reorder_level = $5 WHERE product_id = $6 "
            "RETURNING product_id",
            pqxx::params{product.name, product.unit, product.sellingPrice,
                         product.stockQuantity, product.reorderLevel,
                         product.id});
    }
    else
    {
        result = transaction.exec(
            "UPDATE products SET product_name = $1, category_id = $2, "
            "unit = $3, selling_price = $4, stock_quantity = $5, "
            "reorder_level = $6 WHERE product_id = $7 "
            "RETURNING product_id",
            pqxx::params{product.name, categoryId, product.unit,
                         product.sellingPrice, product.stockQuantity,
                         product.reorderLevel, product.id});
    }

    transaction.commit();
    return !result.empty();
}

bool Database::deleteProduct(int productId)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "DELETE FROM products WHERE product_id = $1 "
        "RETURNING product_id",
        pqxx::params{productId});
    transaction.commit();
    return !result.empty();
}

std::vector<Supplier> Database::getSuppliers()
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        "SELECT supplier_id, supplier_name, COALESCE(phone, ''), "
        "COALESCE(address, '') FROM suppliers ORDER BY supplier_id");

    std::vector<Supplier> suppliers;
    for (const pqxx::row_ref row : rows)
    {
        suppliers.push_back(readSupplier(row));
    }

    transaction.commit();
    return suppliers;
}

bool Database::findSupplier(int supplierId, Supplier &supplier)
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        "SELECT supplier_id, supplier_name, COALESCE(phone, ''), "
        "COALESCE(address, '') FROM suppliers WHERE supplier_id = $1",
        pqxx::params{supplierId});

    if (rows.empty())
    {
        transaction.commit();
        return false;
    }

    supplier = readSupplier(rows[0]);
    transaction.commit();
    return true;
}

int Database::addSupplier(const Supplier &supplier)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "INSERT INTO suppliers (supplier_name, phone, address) "
        "VALUES ($1, NULLIF($2, ''), NULLIF($3, '')) "
        "RETURNING supplier_id",
        pqxx::params{supplier.name, supplier.phoneNumber, supplier.address});
    int supplierId = result[0][0].as<int>();
    transaction.commit();
    return supplierId;
}

bool Database::updateSupplier(const Supplier &supplier)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "UPDATE suppliers SET supplier_name = $1, "
        "phone = NULLIF($2, ''), address = NULLIF($3, '') "
        "WHERE supplier_id = $4 RETURNING supplier_id",
        pqxx::params{supplier.name, supplier.phoneNumber, supplier.address,
                     supplier.id});
    transaction.commit();
    return !result.empty();
}

bool Database::deleteSupplier(int supplierId)
{
    pqxx::work transaction(*conn);
    pqxx::result result = transaction.exec(
        "DELETE FROM suppliers WHERE supplier_id = $1 "
        "RETURNING supplier_id",
        pqxx::params{supplierId});
    transaction.commit();
    return !result.empty();
}

std::vector<Purchase> Database::getPurchases()
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        purchaseSelect + " ORDER BY p.purchase_date DESC, p.purchase_id DESC");

    std::vector<Purchase> purchases;
    for (const pqxx::row_ref row : rows)
    {
        purchases.push_back(readPurchase(row));
    }

    transaction.commit();
    return purchases;
}

bool Database::findPurchase(int purchaseId, Purchase &purchase)
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        purchaseSelect +
            " WHERE p.purchase_id = $1 ORDER BY pi.purchase_item_id LIMIT 1",
        pqxx::params{purchaseId});

    if (rows.empty())
    {
        transaction.commit();
        return false;
    }

    purchase = readPurchase(rows[0]);
    transaction.commit();
    return true;
}

int Database::recordPurchase(const Purchase &purchase)
{
    if (purchase.quantityPurchased <= 0 || purchase.unitCost < 0.01)
    {
        throw std::runtime_error(
            "Purchase quantity must be positive and unit cost must be at least 0.01 ETB.");
    }

    pqxx::work transaction(*conn);
    pqxx::result supplierResult = transaction.exec(
        "SELECT supplier_id FROM suppliers WHERE supplier_id = $1",
        pqxx::params{purchase.supplierId});

    if (supplierResult.empty())
    {
        throw std::runtime_error("Supplier ID does not exist.");
    }

    pqxx::result productResult = transaction.exec(
        "SELECT product_name FROM products WHERE product_id = $1 FOR UPDATE",
        pqxx::params{purchase.productId});

    if (productResult.empty())
    {
        throw std::runtime_error("Product ID does not exist.");
    }

    checkProductName(purchase.productName,
                     productResult[0][0].as<std::string>(),
                     purchase.productId);

    pqxx::result purchaseResult = transaction.exec(
        "INSERT INTO purchases (supplier_id, purchase_date) "
        "VALUES ($1, $2::timestamp) RETURNING purchase_id",
        pqxx::params{purchase.supplierId, purchase.purchaseDate});
    int purchaseId = purchaseResult[0][0].as<int>();

    transaction.exec(
        "INSERT INTO purchase_items "
        "(purchase_id, product_id, quantity, unit_cost) "
        "VALUES ($1, $2, $3, $4)",
        pqxx::params{purchaseId, purchase.productId,
                     purchase.quantityPurchased, purchase.unitCost}).no_rows();

    transaction.exec(
        "UPDATE products SET stock_quantity = stock_quantity + $1 "
        "WHERE product_id = $2",
        pqxx::params{purchase.quantityPurchased, purchase.productId}).no_rows();

    transaction.commit();
    return purchaseId;
}

std::vector<Sale> Database::getSales()
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        saleSelect + " ORDER BY s.sale_date DESC, s.sale_id DESC");

    std::vector<Sale> sales;
    for (const pqxx::row_ref row : rows)
    {
        sales.push_back(readSale(row));
    }

    transaction.commit();
    return sales;
}

bool Database::findSale(int saleId, Sale &sale)
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        saleSelect +
            " WHERE s.sale_id = $1 ORDER BY si.sale_item_id LIMIT 1",
        pqxx::params{saleId});

    if (rows.empty())
    {
        transaction.commit();
        return false;
    }

    sale = readSale(rows[0]);
    transaction.commit();
    return true;
}

int Database::recordSale(Sale &sale)
{
    if (sale.quantitySold <= 0 || sale.unitSellingPrice < 0.01)
    {
        throw std::runtime_error(
            "Sale quantity must be positive and selling price must be at least 0.01 ETB.");
    }

    pqxx::work transaction(*conn);
    pqxx::result productResult = transaction.exec(
        "SELECT product_name, stock_quantity FROM products "
        "WHERE product_id = $1 FOR UPDATE",
        pqxx::params{sale.productId});

    if (productResult.empty())
    {
        throw std::runtime_error("Product ID does not exist.");
    }

    checkProductName(sale.productName,
                     productResult[0][0].as<std::string>(),
                     sale.productId);

    int availableStock = productResult[0][1].as<int>();
    if (sale.quantitySold > availableStock)
    {
        throw std::runtime_error(
            "Not enough stock. Available quantity: " +
            std::to_string(availableStock) + ".");
    }

    pqxx::result saleResult = transaction.exec(
        "INSERT INTO sales (sale_date) VALUES ($1::timestamp) "
        "RETURNING sale_id",
        pqxx::params{sale.saleDate});
    int saleId = saleResult[0][0].as<int>();

    pqxx::result itemResult = transaction.exec(
        "INSERT INTO sale_items (sale_id, product_id, quantity, unit_price) "
        "VALUES ($1, $2, $3, $4) RETURNING unit_price",
        pqxx::params{saleId, sale.productId, sale.quantitySold,
                     sale.unitSellingPrice});
    sale.unitSellingPrice = itemResult[0][0].as<double>();
    sale.totalAmount = sale.quantitySold * sale.unitSellingPrice;

    pqxx::result stockResult = transaction.exec(
        "UPDATE products SET stock_quantity = stock_quantity - $1 "
        "WHERE product_id = $2 AND stock_quantity >= $1 "
        "RETURNING stock_quantity",
        pqxx::params{sale.quantitySold, sale.productId});

    if (stockResult.empty())
    {
        throw std::runtime_error(
            "Stock changed before the sale could be completed. Please try again.");
    }

    transaction.commit();
    return saleId;
}

std::vector<Sale> Database::getSalesForDate(const std::string &date)
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        saleSelect +
            " WHERE s.sale_date >= $1::date "
            "AND s.sale_date < ($1::date + INTERVAL '1 day') "
            "ORDER BY s.sale_date, s.sale_id",
        pqxx::params{date});

    std::vector<Sale> sales;
    for (const pqxx::row_ref row : rows)
    {
        sales.push_back(readSale(row));
    }

    transaction.commit();
    return sales;
}

std::vector<Sale> Database::getSalesForMonth(const std::string &month)
{
    std::string monthStart = month + "-01";
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        saleSelect +
            " WHERE s.sale_date >= $1::date "
            "AND s.sale_date < ($1::date + INTERVAL '1 month') "
            "ORDER BY s.sale_date, s.sale_id",
        pqxx::params{monthStart});

    std::vector<Sale> sales;
    for (const pqxx::row_ref row : rows)
    {
        sales.push_back(readSale(row));
    }

    transaction.commit();
    return sales;
}

std::vector<Product> Database::getLowStockProducts()
{
    pqxx::work transaction(*conn);
    pqxx::result rows = transaction.exec(
        productSelect +
            " WHERE p.stock_quantity <= p.reorder_level "
            "ORDER BY p.stock_quantity, p.product_name");

    std::vector<Product> products;
    for (const pqxx::row_ref row : rows)
    {
        products.push_back(readProduct(row));
    }

    transaction.commit();
    return products;
}
