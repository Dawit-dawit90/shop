#include "categories.h"
#include "database.h"

#include <iostream>
#include <limits>
#include <stdexcept>
#include <vector>

using namespace std;

namespace
{
    int readCategoryMenuChoice()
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

    int readCategoryId(const string &prompt)
    {
        int categoryId;

        while (true)
        {
            cout << prompt;

            if (cin >> categoryId)
            {
                cin.ignore(numeric_limits<streamsize>::max(), '\n');

                if (categoryId > 0)
                {
                    return categoryId;
                }
            }
            else
            {
                cin.clear();
                cin.ignore(numeric_limits<streamsize>::max(), '\n');
            }

            cout << "Please enter a positive whole-number category ID.\n";
        }
    }

    string readCategoryName()
    {
        string name;

        while (true)
        {
            cout << "Category name: ";
            getline(cin, name);

            if (!name.empty())
            {
                return name;
            }

            cout << "Category name cannot be empty. Please try again.\n";
        }
    }

    void viewCategories(Database &database)
    {
        vector<Category> categories = database.getCategories();

        cout << "\n                         CATEGORIES\n";
        cout << "---------------------------------------------\n";
        cout << "Category ID  Category Name\n";
        cout << "---------------------------------------------\n";

        if (categories.empty())
        {
            cout << "No categories are currently available.\n";
        }
        else
        {
            for (const Category &category : categories)
            {
                cout << category.id << "            " << category.name << '\n';
            }
        }

        cout << '\n';
    }

    void addCategory(Database &database)
    {
        string name = readCategoryName();
        int categoryId = database.addCategory(name);

        cout << "Category added successfully. Category ID: "
             << categoryId << "\n\n";
    }

    void updateCategory(Database &database)
    {
        int categoryId = readCategoryId("Enter Category ID to update: ");
        Category category;

        if (!database.findCategory(categoryId, category))
        {
            cout << "No category found with ID " << categoryId << ".\n\n";
            return;
        }

        cout << "Current category name: " << category.name << '\n';
        string newName = readCategoryName();

        if (database.updateCategory(categoryId, newName))
        {
            cout << "Category updated successfully.\n\n";
        }
        else
        {
            cout << "No category found with ID " << categoryId << ".\n\n";
        }
    }

    void deleteCategory(Database &database)
    {
        int categoryId = readCategoryId("Enter Category ID to delete: ");
        Category category;

        if (!database.findCategory(categoryId, category))
        {
            cout << "No category found with ID " << categoryId << ".\n\n";
            return;
        }

        char answer;
        while (true)
        {
            cout << "Delete category \"" << category.name << "\"? (Y/N): ";
            cin >> answer;
            cin.ignore(numeric_limits<streamsize>::max(), '\n');

            if (answer == 'Y' || answer == 'y')
            {
                if (database.deleteCategory(categoryId))
                {
                    cout << "Category deleted successfully.\n\n";
                }
                else
                {
                    cout << "No category found with ID " << categoryId << ".\n\n";
                }
                return;
            }

            if (answer == 'N' || answer == 'n')
            {
                cout << "Category was not deleted.\n\n";
                return;
            }

            cout << "Please enter Y for yes or N for no.\n";
        }
    }
}

void manageCategories(Database &database)
{
    bool returnToMainMenu = false;

    while (!returnToMainMenu)
    {
        cout << "\n=================== CATEGORY MANAGEMENT ===================\n";
        cout << "1. Add Category\n";
        cout << "2. View Categories\n";
        cout << "3. Update Category\n";
        cout << "4. Delete Category\n";
        cout << "5. Back to Main Menu\n";
        cout << "------------------------------------------------------------\n";

        int choice = readCategoryMenuChoice();

        try
        {
            switch (choice)
            {
            case 1:
                addCategory(database);
                break;
            case 2:
                viewCategories(database);
                break;
            case 3:
                updateCategory(database);
                break;
            case 4:
                deleteCategory(database);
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
