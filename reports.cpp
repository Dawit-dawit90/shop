#include "reports.h"
#include "database.h"

#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

using namespace std;

namespace
{
    int readReportsMenuChoice()
    {
        int choice;

        while (true)
        {
            cout << "Choose an option (1-5): ";

            if (cin >> choice)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (choice >= 1 && choice <= 5)
                {
                    return choice;
                }

                cout << "Please choose a number from 1 to 5.\n";
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
                cout << "Invalid input. Enter a number from 1 to 5.\n";
            }
        }
    }

    bool containsOnlyDigits(const string &value, int start, int end)
    {
        for (int index = start; index < end; index++)
        {
            if (value[index] < '0' || value[index] > '9')
            {
                return false;
            }
        }

        return true;
    }

    string readReportDate(bool monthOnly)
    {
        string value;
        int requiredLength = monthOnly ? 7 : 10;

        while (true)
        {
            cout << (monthOnly ? "Enter month (YYYY-MM): "
                               : "Enter date (YYYY-MM-DD): ");
            getline(cin, value);

            bool correctFormat = static_cast<int>(value.length()) == requiredLength
                && value[4] == '-';

            if (!monthOnly && correctFormat)
            {
                correctFormat = value[7] == '-';
            }

            if (correctFormat && containsOnlyDigits(value, 0, 4)
                && containsOnlyDigits(value, 5, 7))
            {
                if (monthOnly || containsOnlyDigits(value, 8, 10))
                {
                    int month = (value[5] - '0') * 10 + (value[6] - '0');

                    if (month >= 1 && month <= 12)
                    {
                        return value;
                    }
                }
            }

            cout << (monthOnly
                ? "Please enter a valid month in YYYY-MM format.\n"
                : "Please enter a date in YYYY-MM-DD format with a month from 01 to 12.\n");
        }
    }

    void displaySalesHeadings()
    {
        cout << left << setw(10) << "Sale ID"
             << setw(12) << "Product ID"
             << setw(22) << "Product Name"
             << right << setw(10) << "Quantity"
             << setw(17) << "Unit Price (ETB)"
             << setw(16) << "Total (ETB)"
             << "  Sale Date\n";
        cout << string(105, '-') << '\n';
    }

    void displaySaleRow(const Sale &sale)
    {
        cout << left << setw(10) << sale.id
             << setw(12) << sale.productId
             << setw(22) << sale.productName
             << right << setw(10) << sale.quantitySold
             << setw(17) << fixed << setprecision(2) << sale.unitSellingPrice
             << setw(16) << sale.totalAmount
             << "  " << sale.saleDate << '\n';
    }

    void showSalesReport(const vector<Sale> &sales, const string &title)
    {
        int numberOfSales = 0;
        double totalSalesAmount = 0;

        cout << "\n                 " << title << '\n';
        cout << string(105, '=') << '\n';
        displaySalesHeadings();

        for (const Sale &sale : sales)
        {
            displaySaleRow(sale);
            numberOfSales++;
            totalSalesAmount += sale.totalAmount;
        }

        if (numberOfSales == 0)
        {
            cout << "No sales found for this period.\n";
        }

        cout << "Number of sales: " << numberOfSales << '\n';
        cout << fixed << setprecision(2)
             << "Total sales: " << totalSalesAmount << " ETB\n\n";
    }

    void showDailySalesReport(Database &database)
    {
        string reportDate = readReportDate(false);
        vector<Sale> sales = database.getSalesForDate(reportDate);
        showSalesReport(sales, "DAILY SALES REPORT: " + reportDate);
    }

    void showMonthlySalesReport(Database &database)
    {
        string reportMonth = readReportDate(true);
        vector<Sale> sales = database.getSalesForMonth(reportMonth);
        showSalesReport(sales, "MONTHLY SALES REPORT: " + reportMonth);
    }

    void displayStockHeadings()
    {
        cout << left << setw(10) << "Product ID"
             << setw(24) << "Product Name"
             << setw(18) << "Category"
             << setw(12) << "Unit"
             << right << setw(14) << "Stock Quantity"
             << setw(16) << "Reorder Level" << '\n';
        cout << string(94, '-') << '\n';
    }

    void displayStockRow(const Product &product)
    {
        cout << left << setw(10) << product.id
             << setw(24) << product.name
             << setw(18) << product.category
             << setw(12) << product.unit
             << right << setw(14) << product.stockQuantity
             << setw(16) << product.reorderLevel << '\n';
    }

    void showAvailableStockReport(Database &database)
    {
        vector<Product> products = database.getProducts();

        cout << "\n                    AVAILABLE STOCK REPORT\n";
        cout << string(94, '=') << '\n';
        displayStockHeadings();

        if (products.empty())
        {
            cout << "No products are currently available.\n";
        }
        else
        {
            for (const Product &product : products)
            {
                displayStockRow(product);
            }
        }

        cout << '\n';
    }

    void showLowStockReport(Database &database)
    {
        vector<Product> products = database.getLowStockProducts();

        cout << "\n                      LOW STOCK PRODUCTS\n";
        cout << "Products at or below their reorder level are listed here.\n";
        cout << string(94, '=') << '\n';
        displayStockHeadings();

        if (products.empty())
        {
            cout << "There are no low-stock products.\n";
        }
        else
        {
            for (const Product &product : products)
            {
                displayStockRow(product);
            }
        }

        cout << '\n';
    }
}

void manageReports(Database &database)
{
    bool returnToMainMenu = false;

    while (!returnToMainMenu)
    {
        cout << "\n=========================== REPORTS ========================\n";
        cout << "1. Daily Sales Report\n";
        cout << "2. Monthly Sales Report\n";
        cout << "3. Available Stock Report\n";
        cout << "4. Low Stock Products\n";
        cout << "5. Back to Main Menu\n";
        cout << "------------------------------------------------------------\n";

        int choice = readReportsMenuChoice();

        try
        {
            switch (choice)
            {
            case 1:
                showDailySalesReport(database);
                break;
            case 2:
                showMonthlySalesReport(database);
                break;
            case 3:
                showAvailableStockReport(database);
                break;
            case 4:
                showLowStockReport(database);
                break;
            case 5:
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
