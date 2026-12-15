#include "products.h"
#include "database.h"

#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <vector>

using namespace std;

namespace
{
    int readProductMenuChoice()
    {
        int choice;

        while (true)
        {
            cout << "Choose an option (1-6): ";

            if (cin >> choice)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (choice >= 1 && choice <= 6)
                {
                    return choice;
                }

                cout << "Please choose a number from 1 to 6.\n";
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
                cout << "Invalid input. Enter a number from 1 to 6.\n";
            }
        }
    }

    int readInteger(const string &prompt, int minimum)
    {
        int value;

        while (true)
        {
            cout << prompt;

            if (cin >> value)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (value >= minimum)
                {
                    return value;
                }
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
            }

            cout << "Please enter a whole number of at least " << minimum << ".\n";
        }
    }

    double readPrice(const string &prompt)
    {
        double price;

        while (true)
        {
            cout << prompt;

            if (cin >> price)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (price >= 0.01)
                {
                    return price;
                }
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
            }

            cout << "Please enter a price of at least 0.01 ETB.\n";
        }
    }

    string readText(const string &prompt)
    {
        string value;

        while (true)
        {
            cout << prompt;
            getline(cin, value);

            if (!value.empty())
            {
                return value;
            }

            cout << "This field cannot be empty. Please try again.\n";
        }
    }

    void displayProduct(const Product &product)
    {
        cout << left << setw(8) << product.id
             << setw(22) << product.name
             << setw(16) << product.category
             << setw(12) << product.unit
             << right << setw(14) << fixed << setprecision(2) << product.sellingPrice
             << setw(12) << product.stockQuantity
             << setw(14) << product.reorderLevel << '\n';
    }

    void displayProductHeadings()
    {
        cout << left << setw(8) << "ID"
             << setw(22) << "Product Name"
             << setw(16) << "Category"
             << setw(12) << "Unit"
             << right << setw(14) << "Price (ETB)"
             << setw(12) << "Stock"
             << setw(14) << "Reorder Level" << '\n';
        cout << string(98, '-') << '\n';
    }

    void viewAllProducts(Database &database)
    {
        vector<Product> products = database.getProducts();

        cout << "\n                         ALL PRODUCTS\n";
        cout << string(98, '=') << '\n';
        displayProductHeadings();

        if (products.empty())
        {
            cout << "No products are currently available.\n";
        }
        else
        {
            for (const Product &product : products)
            {
                displayProduct(product);
            }
        }

        cout << '\n';
    }

    void searchProduct(Database &database)
    {
        int productId = readInteger("Enter Product ID to search: ", 1);
        Product product;

        if (!database.findProduct(productId, product))
        {
            cout << "No product found with ID " << productId << ".\n\n";
            return;
        }

        cout << "\n                         PRODUCT FOUND\n";
        displayProductHeadings();
        displayProduct(product);
        cout << '\n';
    }

    void addProduct(Database &database)
    {
        Product product{};
        product.name = readText("Product name: ");
        product.category = readText("Category (must already exist): ");
        product.unit = readText("Unit (for example kg, liter, piece): ");
        product.sellingPrice = readPrice("Selling price (ETB): ");
        product.stockQuantity = readInteger("Stock quantity: ", 0);
        product.reorderLevel = readInteger("Reorder level: ", 0);

        product.id = database.addProduct(product);

        cout << "Product added successfully. Product ID: "
             << product.id << "\n\n";
    }

    void updateProduct(Database &database)
    {
        int productId = readInteger("Enter Product ID to update: ", 1);
        Product product;

        if (!database.findProduct(productId, product))
        {
            cout << "No product found with ID " << productId << ".\n\n";
            return;
        }

        cout << "Enter the new information for this product.\n";
        product.name = readText("Product name: ");
        product.category = readText("Category: ");
        product.unit = readText("Unit: ");
        product.sellingPrice = readPrice("Selling price (ETB): ");
        product.stockQuantity = readInteger("Stock quantity: ", 0);
        product.reorderLevel = readInteger("Reorder level: ", 0);

        if (database.updateProduct(product))
        {
            cout << "Product updated successfully.\n\n";
        }
        else
        {
            cout << "No product found with ID " << productId << ".\n\n";
        }
    }

    void deleteProduct(Database &database)
    {
        int productId = readInteger("Enter Product ID to delete: ", 1);
        Product product;

        if (!database.findProduct(productId, product))
        {
            cout << "No product found with ID " << productId << ".\n\n";
            return;
        }

        char answer;
        while (true)
        {
            cout << "Delete " << product.name << "? (Y/N): ";
            cin >> answer;
            cin.ignore(numeric_limits<streamsize>::max(), '\n');

            if (answer == 'Y' || answer == 'y')
            {
                if (database.deleteProduct(productId))
                {
                    cout << "Product deleted successfully.\n\n";
                }
                else
                {
                    cout << "No product found with ID " << productId << ".\n\n";
                }
                return;
            }

            if (answer == 'N' || answer == 'n')
            {
                cout << "Product was not deleted.\n\n";
                return;
            }

            cout << "Please enter Y for yes or N for no.\n";
        }
    }
}

void manageProducts(Database &database)
{
    bool returnToMainMenu = false;

    while (!returnToMainMenu)
    {
        cout << "\n==================== PRODUCT MANAGEMENT ====================\n";
        cout << "1. Add New Product\n";
        cout << "2. View All Products\n";
        cout << "3. Search Product\n";
        cout << "4. Update Product\n";
        cout << "5. Delete Product\n";
        cout << "6. Back to Main Menu\n";
        cout << "------------------------------------------------------------\n";

        int choice = readProductMenuChoice();

        try
        {
            switch (choice)
            {
            case 1:
                addProduct(database);
                break;
            case 2:
                viewAllProducts(database);
                break;
            case 3:
                searchProduct(database);
                break;
            case 4:
                updateProduct(database);
                break;
            case 5:
                deleteProduct(database);
                break;
            case 6:
                returnToMainMenu = true;
                break;
            }
        }
        catch (const pqxx::failure &error)
        {
            cout << "Database operation failed: " << error.what() << "\n\n";
        }
        catch (const runtime_error &error)
        {
            cout << "Database operation failed: " << error.what() << "\n\n";
        }
    }
}
