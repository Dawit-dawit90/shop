#include "purchases.h"
#include "database.h"

#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <vector>

using namespace std;

namespace
{
    int readPurchaseMenuChoice()
    {
        int choice;

        while (true)
        {
            cout << "Choose an option (1-4): ";

            if (cin >> choice)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (choice >= 1 && choice <= 4)
                {
                    return choice;
                }

                cout << "Please choose a number from 1 to 4.\n";
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
                cout << "Invalid input. Enter a number from 1 to 4.\n";
            }
        }
    }

    int readWholeNumber(const string &prompt, int minimum)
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

    double readUnitCost()
    {
        double unitCost;

        while (true)
        {
            cout << "Unit cost (ETB): ";

            if (cin >> unitCost)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (unitCost >= 0.01)
                {
                    return unitCost;
                }
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
            }

            cout << "Please enter a unit cost of at least 0.01 ETB.\n";
        }
    }

    string readRequiredText(const string &prompt)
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

    void displayPurchaseHeadings()
    {
        cout << left << setw(12) << "Purchase ID"
             << setw(12) << "Supplier ID"
             << setw(12) << "Product ID"
             << setw(24) << "Product Name"
             << right << setw(10) << "Quantity"
             << setw(16) << "Unit Cost (ETB)"
             << "  Purchase Date\n";
        cout << string(103, '-') << '\n';
    }

    void displayPurchase(const Purchase &purchase)
    {
        cout << left << setw(12) << purchase.id
             << setw(12) << purchase.supplierId
             << setw(12) << purchase.productId
             << setw(24) << purchase.productName
             << right << setw(10) << purchase.quantityPurchased
             << setw(16) << fixed << setprecision(2) << purchase.unitCost
             << "  " << purchase.purchaseDate << '\n';
    }

    void viewAllPurchases(Database &database)
    {
        vector<Purchase> purchases = database.getPurchases();

        cout << "\n                         ALL PURCHASES\n";
        cout << string(103, '=') << '\n';
        displayPurchaseHeadings();

        if (purchases.empty())
        {
            cout << "No purchases are currently available.\n";
        }
        else
        {
            for (const Purchase &purchase : purchases)
            {
                displayPurchase(purchase);
            }
        }

        cout << '\n';
    }

    void searchPurchase(Database &database)
    {
        int purchaseId = readWholeNumber("Enter Purchase ID to search: ", 1);
        Purchase purchase;

        if (!database.findPurchase(purchaseId, purchase))
        {
            cout << "No purchase found with ID " << purchaseId << ".\n\n";
            return;
        }

        cout << "\n                         PURCHASE FOUND\n";
        displayPurchaseHeadings();
        displayPurchase(purchase);
        cout << '\n';
    }

    void recordPurchase(Database &database)
    {
        Purchase purchase{};
        purchase.supplierId = readWholeNumber("Supplier ID: ", 1);
        purchase.productId = readWholeNumber("Product ID: ", 1);
        purchase.productName = readRequiredText(
            "Product name (must match product ID): ");
        purchase.quantityPurchased = readWholeNumber("Quantity purchased: ", 1);
        purchase.unitCost = readUnitCost();
        purchase.purchaseDate = readRequiredText(
            "Purchase date (for example 2026-12-14): ");

        purchase.id = database.recordPurchase(purchase);

        cout << "Purchase recorded successfully. Purchase ID: "
             << purchase.id << "\n\n";
    }
}

void managePurchases(Database &database)
{
    bool returnToMainMenu = false;

    while (!returnToMainMenu)
    {
        cout << "\n==================== PURCHASE MANAGEMENT ===================\n";
        cout << "1. Record New Purchase\n";
        cout << "2. View All Purchases\n";
        cout << "3. Search Purchase\n";
        cout << "4. Back to Main Menu\n";
        cout << "------------------------------------------------------------\n";

        int choice = readPurchaseMenuChoice();

        try
        {
            switch (choice)
            {
            case 1:
                recordPurchase(database);
                break;
            case 2:
                viewAllPurchases(database);
                break;
            case 3:
                searchPurchase(database);
                break;
            case 4:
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
