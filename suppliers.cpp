#include "suppliers.h"
#include "database.h"

#include <iomanip>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <vector>

using namespace std;

namespace
{
    int readSupplierMenuChoice()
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

    int readSupplierId(const string &prompt)
    {
        int supplierId;

        while (true)
        {
            cout << prompt;

            if (cin >> supplierId)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (supplierId > 0)
                {
                    return supplierId;
                }
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
            }

            cout << "Please enter a positive whole-number supplier ID.\n";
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

    void displaySupplierHeadings()
    {
        cout << left << setw(14) << "Supplier ID"
             << setw(25) << "Supplier Name"
             << setw(22) << "Phone Number"
             << "Address\n";
        cout << string(85, '-') << '\n';
    }

    void displaySupplier(const Supplier &supplier)
    {
        cout << left << setw(14) << supplier.id
             << setw(25) << supplier.name
             << setw(22) << supplier.phoneNumber
             << supplier.address << '\n';
    }

    void viewAllSuppliers(Database &database)
    {
        vector<Supplier> suppliers = database.getSuppliers();

        cout << "\n                         ALL SUPPLIERS\n";
        cout << string(85, '=') << '\n';
        displaySupplierHeadings();

        if (suppliers.empty())
        {
            cout << "No suppliers are currently available.\n";
        }
        else
        {
            for (const Supplier &supplier : suppliers)
            {
                displaySupplier(supplier);
            }
        }

        cout << '\n';
    }

    void searchSupplier(Database &database)
    {
        int supplierId = readSupplierId("Enter Supplier ID to search: ");
        Supplier supplier;

        if (!database.findSupplier(supplierId, supplier))
        {
            cout << "No supplier found with ID " << supplierId << ".\n\n";
            return;
        }

        cout << "\n                         SUPPLIER FOUND\n";
        displaySupplierHeadings();
        displaySupplier(supplier);
        cout << '\n';
    }

    void addSupplier(Database &database)
    {
        Supplier supplier{};
        supplier.name = readRequiredText("Supplier name: ");
        supplier.phoneNumber = readRequiredText("Phone number: ");
        supplier.address = readRequiredText("Address: ");

        supplier.id = database.addSupplier(supplier);

        cout << "Supplier added successfully. Supplier ID: "
             << supplier.id << "\n\n";
    }

    void updateSupplier(Database &database)
    {
        int supplierId = readSupplierId("Enter Supplier ID to update: ");
        Supplier supplier;

        if (!database.findSupplier(supplierId, supplier))
        {
            cout << "No supplier found with ID " << supplierId << ".\n\n";
            return;
        }

        cout << "Enter the updated supplier information.\n";
        supplier.name = readRequiredText("Supplier name: ");
        supplier.phoneNumber = readRequiredText("Phone number: ");
        supplier.address = readRequiredText("Address: ");

        if (database.updateSupplier(supplier))
        {
            cout << "Supplier updated successfully.\n\n";
        }
        else
        {
            cout << "No supplier found with ID " << supplierId << ".\n\n";
        }
    }

    void deleteSupplier(Database &database)
    {
        int supplierId = readSupplierId("Enter Supplier ID to delete: ");
        Supplier supplier;

        if (!database.findSupplier(supplierId, supplier))
        {
            cout << "No supplier found with ID " << supplierId << ".\n\n";
            return;
        }

        char answer;
        while (true)
        {
            cout << "Delete supplier \"" << supplier.name << "\"? (Y/N): ";
            cin >> answer;
            cin.ignore(numeric_limits<streamsize>::max(), '\n');

            if (answer == 'Y' || answer == 'y')
            {
                if (database.deleteSupplier(supplierId))
                {
                    cout << "Supplier deleted successfully.\n\n";
                }
                else
                {
                    cout << "No supplier found with ID " << supplierId << ".\n\n";
                }
                return;
            }

            if (answer == 'N' || answer == 'n')
            {
                cout << "Supplier was not deleted.\n\n";
                return;
            }

            cout << "Please enter Y for yes or N for no.\n";
        }
    }
}

void manageSuppliers(Database &database)
{
    bool returnToMainMenu = false;

    while (!returnToMainMenu)
    {
        cout << "\n==================== SUPPLIER MANAGEMENT ===================\n";
        cout << "1. Add Supplier\n";
        cout << "2. View All Suppliers\n";
        cout << "3. Search Supplier\n";
        cout << "4. Update Supplier\n";
        cout << "5. Delete Supplier\n";
        cout << "6. Back to Main Menu\n";
        cout << "------------------------------------------------------------\n";

        int choice = readSupplierMenuChoice();

        try
        {
            switch (choice)
            {
            case 1:
                addSupplier(database);
                break;
            case 2:
                viewAllSuppliers(database);
                break;
            case 3:
                searchSupplier(database);
                break;
            case 4:
                updateSupplier(database);
                break;
            case 5:
                deleteSupplier(database);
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
