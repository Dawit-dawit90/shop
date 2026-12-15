#include "sales.h"
#include "database.h"

#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <vector>

using namespace std;

namespace
{
    int readSalesMenuChoice()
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

    double readSellingPrice()
    {
        double price;

        while (true)
        {
            cout << "Unit selling price (ETB): ";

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

            cout << "Please enter a selling price of at least 0.01 ETB.\n";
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

    void displaySaleHeadings()
    {
        cout << left << setw(10) << "Sale ID"
             << setw(12) << "Product ID"
             << setw(24) << "Product Name"
             << right << setw(10) << "Quantity"
             << setw(18) << "Unit Price (ETB)"
             << setw(18) << "Total (ETB)"
             << "  Sale Date\n";
        cout << string(111, '-') << '\n';
    }

    void displaySale(const Sale &sale)
    {
        cout << left << setw(10) << sale.id
             << setw(12) << sale.productId
             << setw(24) << sale.productName
             << right << setw(10) << sale.quantitySold
             << setw(18) << fixed << setprecision(2) << sale.unitSellingPrice
             << setw(18) << sale.totalAmount
             << "  " << sale.saleDate << '\n';
    }

    void viewAllSales(Database &database)
    {
        vector<Sale> sales = database.getSales();

        cout << "\n                         ALL SALES\n";
        cout << string(111, '=') << '\n';
        displaySaleHeadings();

        if (sales.empty())
        {
            cout << "No sales are currently available.\n";
        }
        else
        {
            for (const Sale &sale : sales)
            {
                displaySale(sale);
            }
        }

        cout << '\n';
    }

    void searchSale(Database &database)
    {
        int saleId = readWholeNumber("Enter Sale ID to search: ", 1);
        Sale sale;

        if (!database.findSale(saleId, sale))
        {
            cout << "No sale found with ID " << saleId << ".\n\n";
            return;
        }

        cout << "\n                         SALE FOUND\n";
        displaySaleHeadings();
        displaySale(sale);
        cout << '\n';
    }

    void recordSale(Database &database)
    {
        Sale sale{};
        sale.productId = readWholeNumber("Product ID: ", 1);
        sale.productName = readRequiredText(
            "Product name (must match product ID): ");
        sale.quantitySold = readWholeNumber("Quantity sold: ", 1);
        sale.unitSellingPrice = readSellingPrice();
        sale.saleDate = readRequiredText("Sale date (for example 2026-12-14): ");
        sale.totalAmount = sale.quantitySold * sale.unitSellingPrice;

        sale.id = database.recordSale(sale);

        cout << fixed << setprecision(2);
        cout << "Sale recorded successfully. Sale ID: " << sale.id << '\n';
        cout << "Total amount: " << sale.totalAmount << " ETB\n\n";
    }
}

void manageSales(Database &database)
{
    bool returnToMainMenu = false;

    while (!returnToMainMenu)
    {
        cout << "\n====================== SALES MANAGEMENT ====================\n";
        cout << "1. Record New Sale\n";
        cout << "2. View All Sales\n";
        cout << "3. Search Sale\n";
        cout << "4. Back to Main Menu\n";
        cout << "------------------------------------------------------------\n";

        int choice = readSalesMenuChoice();

        try
        {
            switch (choice)
            {
            case 1:
                recordSale(database);
                break;
            case 2:
                viewAllSales(database);
                break;
            case 3:
                searchSale(database);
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
