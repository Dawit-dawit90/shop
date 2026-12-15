
#include <iostream>
#include <cstdlib>
#include <pqxx/pqxx>

using namespace std;

int main()
{
    try
    {
        // Read the Neon connection string securely from an environment variable.
        const char* connectionString = getenv("DATABASE_URL");

        if (connectionString == nullptr)
        {
            cout << "Database connection string not found!" << endl;
            return 1;
        }

        // Connect to PostgreSQL.
        pqxx::connection conn(connectionString);

        if (conn.is_open())
        {
            cout << "Successfully connected to Neon PostgreSQL!" << endl;
            cout << "Database: " << conn.dbname() << endl;
        }

        // Test the connection with a simple query.
        pqxx::work transaction(conn);

        pqxx::result result = transaction.exec("SELECT 1");

        cout << "Connection test result: "
             << result[0][0].as<int>() << endl;

        transaction.commit();
    }
    catch (const exception& e)
    {
        cerr << "Connection error: " << e.what() << endl;
        return 1;
    }

    return 0;
}
