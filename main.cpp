#include <iostream>
#include <limits>
#include <stdexcept>
#include "categories.h"
#include "database.h"
#include "purchases.h"
#include "products.h"
#include "reports.h"
#include "sales.h"
#include "suppliers.h"

using namespace std;

// Displays the application title and welcome message.
void showWelcomeScreen()
{
    cout << "============================================================\n";
    cout << "       SHOP INVENTORY AND SALES MANAGEMENT SYSTEM\n";
    cout << "============================================================\n";
    cout << "             Welcome to Shop Management System\n\n";
}

// Displays the main menu and returns a valid choice from 1 to 7.
int readMainMenuChoice()
{
    int choice;

    while (true)
    {
        cout << "Main Menu:\n";
        cout << "------------------------------------------------------------\n";
        cout << "1. Manage Products\n";
        cout << "2. Manage Categories\n";
        cout << "3. Manage Suppliers\n";
        cout << "4. Manage Purchases\n";
        cout << "5. Manage Sales\n";
        cout << "6. View Reports\n";
        cout << "7. Exit\n";
        cout << "------------------------------------------------------------\n";
        cout << "Choose an option (1-7): ";

        if (cin >> choice)
        {
            // Discard any extra characters on the same input line.
            cin.ignore(numeric_limits<streamsize>::max(), '\n');

            if (choice >= 1 && choice <= 7)
            {
                return choice;
            }

            cout << "\nPlease choose a number from 1 to 7.\n\n";
        }
        else
        {
            // Clear invalid text input so the menu can be shown again.
            cin.clear();
            cin.ignore(numeric_limits<streamsize>::max(), '\n');
            cout << "\nInvalid input. Please enter a number from 1 to 7.\n\n";
        }
    }
}

// Asks the user to confirm before closing the application.
bool confirmExit()
{
    char answer;

    while (true)
    {
        cout << "Are you sure you want to exit? (Y/N): ";
        cin >> answer;
        cin.ignore(numeric_limits<streamsize>::max(), '\n');

        if (answer == 'Y' || answer == 'y')
        {
            return true;
        }

        if (answer == 'N' || answer == 'n')
        {
            return false;
        }

        cout << "Please enter Y for yes or N for no.\n";
    }
}

int main()
{
    showWelcomeScreen();

    try
    {
        Database database;

        bool keepRunning = true;

        while (keepRunning)
        {
            int choice = readMainMenuChoice();

            switch (choice)
            {
            case 1:
                manageProducts(database);
                break;
            case 2:
                manageCategories(database);
                break;
            case 3:
                manageSuppliers(database);
                break;
            case 4:
                managePurchases(database);
                break;
            case 5:
                manageSales(database);
                break;
            case 6:
                manageReports(database);
                break;
            case 7:
                if (confirmExit())
                {
                    keepRunning = false;
                    cout << "\nThank you for using Shop Management System. Goodbye!\n";
                }
                else
                {
                    cout << "\nReturning to the main menu.\n\n";
                }
                break;
            }
        }
    }
    catch (const pqxx::failure &error)
    {
        cerr << "Database connection failed: " << error.what() << '\n';
        return 1;
    }
    catch (const runtime_error &error)
    {
        cerr << "Database connection failed: " << error.what() << '\n';
        return 1;
    }

    return 0;
}
