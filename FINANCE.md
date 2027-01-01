# Personal Finance

Open **Finance** to track a local ledger. All amounts use a single workspace currency and two decimal places. Set the currency before adding records. Currency changes are blocked while records exist.

## Views

- **Overview** shows monthly income, expenses, net balance, daily spending and spending by category.
- **Transactions** lets you add, edit and delete income and expenses. Use the month selector to change the displayed period.
- **Budgets** sets a monthly limit per category. Category matching is case-insensitive.
- **Recurring** defines weekly, monthly or yearly payments. The next 45 days are shown. Select **Record** to create a ledger entry for an occurrence. Payments are never charged or recorded automatically. A recorded occurrence cannot be recorded twice unless its ledger entry is deleted.

Monthly and yearly schedules use the last valid day when the original day is absent. Pausing a template hides its upcoming occurrences. Editing or deleting a template leaves existing ledger entries intact.

## Storage

Data is stored in `.local/finance/data.sqlite3` by default. Override the database path with `RKHS_FINANCE_DB`. Back up the database using SQLite backup facilities or while the backend is stopped.

Finance data is shared with anyone who can access the RKHS server. Use a trusted network and appropriate access controls.
