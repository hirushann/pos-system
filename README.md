# POS System — Single-Shop Point of Sale & Inventory

A Point of Sale and Inventory Management system for one retail shop (built for vehicle spare parts shops in Sri Lanka). Each client gets their own copy: their own domain, database and settings. For the multi-shop, self-serve version, see the separate `corner-cash-point-pos` project.

- **Currency:** Sri Lankan Rupees (`Rs. 1,250.00` / LKR)
- **Time Zone:** `Asia/Colombo` (UTC+05:30)
- **Architecture:** Next.js App Router (TypeScript strict mode), MySQL, Drizzle ORM, Better Auth, Tailwind CSS, shadcn/ui.

---

## Table of Contents
1. [Prerequisites & System Requirements](#prerequisites--system-requirements)
2. [Fresh Setup on a New Mac](#fresh-setup-on-a-new-mac)
3. [Environment Variables (.env.local)](#environment-variables-envlocal)
4. [Database Initialization & Migrations](#database-initialization--migrations)
5. [Creating the Store Owner](#creating-the-store-owner)
   - [Setting Up a New Client](#setting-up-a-new-client)
6. [Available npm Scripts](#available-npm-scripts)
7. [Running Tests](#running-tests)
8. [Database Backup & Restore](#database-backup--restore)
9. [Role Permissions & Security](#role-permissions--security)

---

## Prerequisites & System Requirements

Before setting up the application on a new Mac, ensure the following are installed:

- **macOS:** macOS Sonoma (14+) or macOS Sequoia (15+)
- **Node.js:** v20.x, v22.x, or v26.x (recommended via [nvm](https://github.com/nvm-sh/nvm) or Homebrew)
- **MySQL:** Version 8.0 or newer (MariaDB 10.5+ also works)
- **Homebrew:** (Package manager for macOS)

To install Node.js and MySQL via Homebrew:
```bash
# Install MySQL
brew install mysql
brew services start mysql

# Install Node.js
brew install node
```

---

## Fresh Setup on a New Mac

### 1. Clone & Enter Project Directory
```bash
git clone <repository-url> pos-system
cd pos-system
```

### 2. Install Project Dependencies
```bash
npm install
```

### 3. Create MySQL Databases
Create the development and test databases (utf8mb4 so all characters are stored correctly):
```bash
mysql -u root -p -e "CREATE DATABASE pos_dev CHARACTER SET utf8mb4; CREATE DATABASE pos_test CHARACTER SET utf8mb4;"
```

### 4. Configure Environment Variables
Copy `.env.example` to `.env.local`:
```bash
cp .env.example .env.local
```

Generate a secure secret for Better Auth:
```bash
openssl rand -hex 32
```

Populate `.env.local` (see [Environment Variables](#environment-variables-envlocal)).

---

## Environment Variables (.env.local)

The application loads environment variables from `.env.local` (which is never committed to Git):

```ini
# Primary development MySQL database (format: mysql://user:password@host:3306/database)
DATABASE_URL=mysql://root:your_password@localhost:3306/pos_dev

# Dedicated test database (never touches pos_dev)
DATABASE_URL_TEST=mysql://root:your_password@localhost:3306/pos_test

# Secret used to encrypt sessions and cookies (generate with openssl rand -hex 32)
BETTER_AUTH_SECRET=your_generated_32_byte_hex_secret

# Root URL for auth callbacks
BETTER_AUTH_URL=http://localhost:3000
```

---

## Database Initialization & Migrations

The database schema lives in `src/db/schema.ts` and is the single source of truth.

### 1. Run Applied Migrations
Apply all schema migrations to your local development database (`pos_dev`):
```bash
npm run db:migrate
```

### 2. (Optional) Seed Sample Spare Parts Catalog
Populate categories (Brakes, Engine, Suspension, Filters, Oils & Fluids), brands, vehicle fitments (Toyota Axio, Premio, HiAce, Suzuki Alto), and initial inventory:
```bash
npm run db:seed
```

---

## Creating the Store Owner

The POS enforces strict role boundaries: cashiers cannot create accounts or access administrative settings. Only the store owner can provision cashier credentials.

Provision the initial store owner account:
```bash
npm run create-owner -- --email owner@example.com --name "Owner Name"
```
*The script prints a generated password once: copy it when it appears. Run it again with the same email to reset that password.*

### Setting Up a New Client

Every client runs their own copy of this system. Nothing in the code is specific to one shop: the shop's name, address, phone, logo, receipt footer, invoice template and label size all live in that client's database and are set from **Settings**.

1. On the client's server, clone the repo and install: `git clone <repository-url> pos-system && cd pos-system && npm install`.
2. Create a MySQL database for the client (e.g. `clientname_pos`) and copy `.env.example` to `.env.local`. Set `DATABASE_URL` to that database, `BETTER_AUTH_URL` to the client's domain (e.g. `https://pos.clientshop.lk`) and a new `BETTER_AUTH_SECRET` (`openssl rand -base64 32`). Never reuse another client's secret.
3. Run `npm run db:migrate`. Skip `npm run db:seed` unless the client wants the sample spare-parts catalogue.
4. Create the client's owner login with `npm run create-owner -- --email ... --name "..."` and hand over the password.
5. Build and start: `npm run build && npm run start`, behind the client's domain with HTTPS.
6. Sign in as the owner and fill in **Settings**: shop name, address, phone, logo, receipt footer, invoice template and label size. Until then the system shows "Your Shop Name" and a neutral placeholder logo, and invoices print without a logo.

To update a client later, `git pull`, `npm install`, `npm run db:migrate`, then rebuild and restart. Their data and settings are untouched.

**Clearing test data before going live:** `npm run db:clear-shop-data` lists what would be deleted; `npm run db:clear-shop-data -- --yes` takes a backup (`npm run db:backup`) and then deletes all products (with their barcodes, part numbers, categories and brands), sales, returns, offline bills, customers and their payments, suppliers with their invoices, payments and returns, stock history, stock-takes and cash-ups. Bill numbers start again at 000001. Users, shop settings, tills and the vehicle makes / models list are kept. It cannot be undone except by restoring that backup.

---

## Available npm Scripts

| Script | Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `next dev` | Starts local Next.js development server on `http://localhost:3000`. |
| `npm run build` | `next build` | Compiles optimized production bundle. |
| `npm run start` | `next start` | Runs the production build server. |
| `npm run lint` | `eslint` | Runs ESLint across all TypeScript and React files. |
| `npm test` | `vitest run` | Runs test suite against `pos_test` (safeguarded against touching `pos_dev`). |
| `npm run db:migrate` | `drizzle-kit migrate` | Applies pending Drizzle migrations to `pos_dev`. |
| `npm run db:generate` | `drizzle-kit generate` | Generates a new migration from schema changes (`-- --name=<name>`). |
| `npm run db:studio` | `drizzle-kit studio` | Launches Drizzle Studio in browser for inspecting data. |
| `npm run db:seed` | `tsx --env-file=.env.local src/db/seed.ts` | Seeds categories, vehicle models, parts, and stock. |
| `npm run db:backup` | `bash scripts/backup.sh` | Takes an automated `mysqldump` backup (gzipped) in `backups/`, keeping the last 30. |
| `npm run db:clear-shop-data` | `tsx src/scripts/clear-shop-data.ts` | Lists the shop's trading data; with `-- --yes` backs up and deletes it (keeps users, settings, tills). |
| `npm run create-owner`| `tsx --env-file=.env.local src/scripts/create-owner.ts` | Creates initial store owner account. |
| `npm run create-superadmin` | `tsx src/scripts/create-owner.ts --super-admin` | Creates (or resets) the developer's hidden super admin login, which can read the activity log. |

---

## Running Tests

All automated tests run via Vitest against the dedicated `pos_test` database:

```bash
npm test
```

### Test Coverage Highlights:
- **`completeSale` Happy Path:** Verifies stock decrements, line item pricing, payment split, and synchronous `stock_movements` ledger insertion within a single database transaction.
- **Atomic Rollback on Insufficient Stock:** Confirms that attempting to sell items exceeding stock on hand aborts the transaction cleanly, leaving stock, sales, and movements untouched.
- **Row-Lock Concurrency (`SELECT ... FOR UPDATE`):** Tests two simultaneous checkout attempts for the last remaining unit; verifies that exactly one transaction succeeds and the other fails without negative stock or deadlocks.
- **Gap-Free Receipt Numbering:** Confirms receipt numbers remain strictly sequential even if a preceding transaction fails.
- **Bill Numbers:** Bills are numbered INV-1, INV-2, … in one running series that never restarts. To carry on from a shop's old system, the owner sets the next number in **Settings → Bill numbers** (e.g. INV-5028); it can only go up, never back to a number already used. Offline bills keep their own till series (T1-000001).
- **Opening Balance and Cash-up:** At the start of the day the checkout asks for the cash put in the drawer (also on **Cash-up → Start of day**). Anyone can set it once; after that only the owner can change it, until the day is closed. The cash-up then expects opening balance + cash sales + cash from credit customers − cash refunds. A day nobody opened closes with the last balance used.
- **Paying a Credit Bill from Sales:** credit bills in **Sales** show what is still unpaid on them, with a **Pay** button (also **Receive Payment** on the bill's own page). A full or part payment taken there clears that bill first; cash goes into the day's cash-up under *Cash from credit customers*. The cash-up also lists the day's credit sales, for reference only.
- **Void Transaction Stock Restoration:** Confirms that voiding a sale updates sale status, logs the void reason, restores stock, and writes a void `stock_movements` entry.
- **Deleting Sales:** Confirms the owner can delete a completed sale (items go back into stock) or a voided sale (stock untouched), that the sale, its items and its stock history lines are removed, other sales and history are kept, a wrong receipt number or a cashier is refused, and a double delete restores stock only once.
- **Cash Payment Balance:** Confirms the cash-given box starts empty (an amount must be typed), the balance to give back is exact to the cent, short or invalid amounts block the sale, and commas/decimals are accepted.
- **Product CSV Import/Export:** Confirms new products get opening stock, barcodes, alternates and new categories/brands; existing products are updated without ever changing stock; blank cells are left alone; errors block the import (or are skipped on request); barcode conflicts are caught; and an export re-imports as "no change".
- **Generated SKUs:** Confirms a new product gets a unique `20xxxxxxxx` SKU that is also its internal barcode (scanning it finds the product), a SKU sent by the client is ignored, products created at the same moment all get different SKUs, and a generated SKU never clashes with an existing SKU or barcode.
- **Role Enforcement:** Confirms cashiers are strictly blocked from voiding sales or adjusting inventory.

---

## Product SKUs and Barcodes

When you add a product, the **SKU is generated automatically** (you never type it): a random, unique 10-digit number such as `2048173906`. **The SKU is also the product's barcode**, so printing a label or scanning the SKU finds the product. It is unique across all SKUs and all barcodes, and it cannot be edited afterwards.

Products created before this change keep the SKU and barcode they already had, so labels you have already printed stay valid.

**Moving from another POS:** import the products with their old SKUs in the `sku` column. Each one is added with that SKU, which is also its barcode, so the labels already stuck on the stock keep scanning and new labels print the same code. SKUs kept this way may use letters, digits, spaces and symbols (up to 64 characters). Products added afterwards get generated SKUs as usual.

## Importing and Exporting Products (CSV)

On the **Products** page the owner has **Export CSV** and **Import CSV** buttons (cashiers do not: the file contains cost prices).

**Export** downloads every product as a UTF-8 CSV that opens correctly in Excel.

**Import** works in two steps: choose a file and read the preview (nothing is saved yet), then press Import.

| Column | Required | Notes |
| :--- | :---: | :--- |
| `sku` | No | **Empty = add a new product** (its SKU is generated). A SKU that exists = update that product. A SKU no product has yet = add a new product that keeps it (codes from an old system). The column can be left out when every row is new |
| `name`, `part_number`, `category` | Yes | |
| `cost_price`, `selling_price` | Yes | `1250`, `1250.50` or `Rs. 1,250.50` |
| `brand`, `description`, `unit`, `bin_location` | No | Unit defaults to `pcs` for new products |
| `supplier` | No | Preferred supplier. Must be the name of a supplier that already exists (add it under Suppliers first). Blank leaves it as it is |
| `stock` | No | Opening stock for NEW products only (see below) |
| `reorder_level`, `active` | No | `active`: yes/no, true/false, 1/0 |
| `genuine` | No | yes/no: a genuine (original manufacturer) part. Blank on a new part: yes when the brand name contains "Genuine" or "OEM" |
| `alternate_part_numbers` | No | Items separated by `;`. `oem:04465-02220;FDB1617` = one OEM number and one alternate |
| `manufacturer_barcodes` | No | Items separated by `;` |
| `internal_barcode` | - | Written on export for reference, ignored on import |

Click **Download template** in the import window for a ready-made file. Column names are flexible (`Price`, `Part No`, `Qty`, `Item Code` ... are understood), the order does not matter, and `,` `;` or tab separated files are accepted (up to 5000 rows / 2 MB).

How an import behaves:

- **Empty SKU cell:** a new product is created with a generated, unique SKU that is also its barcode. If `stock` is above 0 it is recorded as an `opening` stock movement. The preview warns when a new row has the part number of a product that already exists, which usually means a file was imported twice.
- **A SKU that exists:** details and prices of that product are updated (SKUs are matched ignoring capitals; the SKU itself never changes).
- **A SKU no product has yet:** a new product is added that keeps this SKU, and it is also its barcode (for codes from the shop's old system, so printed labels still scan). It must not already be another product's barcode, and it may only use plain letters, digits, spaces and symbols.
- **Stock of existing products is never changed by an import**: use Inventory > Adjust stock. The preview warns when the file's stock differs from the real stock.
- **Blank optional cell:** leaves the current value alone (so a blank cannot clear a value).
- **Alternate part numbers:** when the cell is filled it **replaces** the product's list. **Barcodes** are only ever **added**, never removed.
- **Unknown supplier:** the row is rejected (suppliers are never created from a product file, because they carry money records). Fix the name or add the supplier first.
- **Unknown category or brand:** created automatically. The preview lists them first so a typo (like "Brakess") is easy to spot.
- **Errors:** rows with errors are listed with the reason and row number. Nothing is imported until you fix the file, or tick **Skip rows with errors**.
- **All or nothing:** the import is one database transaction. The file is checked again when you press Import, so a stale preview can never save bad data.
- A barcode that already belongs to another product, or is used twice in the file, is an error.

---

## Suppliers and Payables

Owner-only. **Suppliers** in the sidebar tracks what the shop owes its suppliers.

- **Suppliers**: contact details and a default credit period (days). Each supplier has its own page with invoices, payments and a price list.
- **Invoices**: record each supplier bill (number, date, due date, amount). The due date is pre-filled from the supplier's credit period. Status is worked out automatically: Unpaid, Partially paid, Paid, or Overdue (still owing past the due date).
- **Payments**: record any number of payments per invoice by cash, bank transfer or cheque. A payment can never be more than the balance owed. Cheques also keep number, bank, cheque date and a status (Pending, Cleared, Bounced).
  - A pending cheque counts as paid, because it has been handed over. If it bounces, mark it Bounced and the amount is owed again.
- **Price list**: per supplier, the part, their quoted price and the date quoted.
- **Products on an invoice (optional):** when adding an invoice you can list the products it delivered. That adds them to stock, sets each product's cost price to what you just paid, and records which supplier it came from. An invoice with no products still works as an amount-only bill and does not touch stock.
- **Returns:** open an invoice that lists products and click *Return goods*. The goods leave stock and the invoice is credited at the price you paid. You can only return what the invoice delivered (minus earlier returns) and what is still in stock.
  - If the invoice was unpaid, the balance just goes down. If it was already paid, the supplier owes you the money: record the **refund** when they pay it back, or **use the credit on another invoice** of the same supplier.
  - Deleting a return puts the goods back in stock. Deleting an invoice takes its goods back out (refused if some were already sold).
- **Preferred supplier on a product:** choose it on the product's Add/Edit form (or with the CSV `supplier` column). It is only a label for who you usually buy from: it never limits who you can buy from. It lets you filter the product list by supplier, see a supplier's products (with stock) on its page, and print the low-stock reorder sheet for one supplier.
- **Same part from different suppliers:** the product page shows a *Bought from* table (last cost, average, quoted price, quantity bought and returned per supplier, cheapest first). While entering an invoice line you also see what this supplier charged last time and who else sells it cheaper.
- An invoice with payments cannot be deleted (remove the payments first), and a supplier with invoices cannot be deleted (mark it inactive).

## Database Backup & Restore

### Taking a Backup
The backup script runs `mysqldump --single-transaction` (a consistent snapshot, no table locks) into the `backups/` directory, gzips it, and automatically retains only the most recent 30 backup files. It needs the `mysqldump` client on the machine:

```bash
npm run db:backup
# or directly:
bash scripts/backup.sh
```

Backups are saved as `backups/pos_backup_YYYYMMDD_HHMMSS.sql.gz` (ignored by `.gitignore`).

### Restoring from a Backup
To restore a backup into `pos_dev`:

```bash
# Restore into an existing (empty or disposable) pos_dev database:
gunzip -c backups/pos_backup_<timestamp>.sql.gz | mysql -u root -p pos_dev

# Or restore into a fresh database:
mysql -u root -p -e "CREATE DATABASE pos_dev_restored CHARACTER SET utf8mb4"
gunzip -c backups/pos_backup_<timestamp>.sql.gz | mysql -u root -p pos_dev_restored
```

---

## Printing 80 mm bills

Bills print on an 80 mm thermal roll by default (**Settings → Invoice template → Paper size**). After a sale, **Print** opens the bill and the browser's print dialog. The printed page is sized to the bill itself (80 mm wide, exactly as long as the bill), so the printer cuts right under it and the browser adds no header or footer. On the till PC, pick the receipt printer once in Chrome's print dialog; Chrome remembers it.

---

## Printing on the Epson LQ-310 (fan-fold, 9.5 x 5.5 in)

To use this instead of the 80 mm bill, set **Paper size** to fan-fold in Settings.

There are two ways to print an invoice:

1. **Straight from the browser (default).** **Print Invoice** opens `/sales/<id>/invoice`, a
   layout that is exactly **241.3 x 139.7 mm** (9.5 x 5.5 in) per form with zero page margin,
   so no browser header/footer and no scaling. In the print dialog choose the 9.5 x 5.5 in
   paper (on a Mac, add it under Paper Size > Manage Custom Sizes), Scale 100%, highest printer
   quality. Up to about 9 items fit on a form; longer invoices continue on the next form.
2. **Plain text with the printer's own fonts (sharper).** See below; needs the print agent.


The plain-text route prints the invoice with **the printer's own built-in fonts**, which is
much sharper than printing a web page as a picture. The POS builds the invoice as text plus
ESC/P printer commands (`src/lib/escp-invoice.ts`). A small helper, the **print agent**
(`scripts/print-agent.mjs`), runs on the computer the printer is plugged into and passes
those bytes straight to the printer.

Each invoice is one 5.5 in form (33 lines, about 14 items); longer invoices continue on the
next form with the headings repeated. The page at `/sales/<id>/text-invoice` shows exactly
what will print.

### One-time setup (on the Mac the printer is connected to)

1. Add the LQ-310 in **System Settings > Printers & Scanners** (USB) so macOS knows it.
2. Find its device address and create a raw queue (a queue that sends data unchanged):
   ```bash
   lpstat -v                      # note the device URI of the LQ-310, e.g. usb://EPSON/LQ-310?serial=...
   sudo lpadmin -p LQ310_RAW -E -v "PASTE-THE-DEVICE-URI-HERE" -m raw
   ```
3. Test that the printer's own fonts work (it should print "Hello" and eject the form):
   ```bash
   printf '\033@\033x1Hello from the LQ-310\r\n\f' | lp -d LQ310_RAW -o raw
   ```
4. Start the print agent (keep this Terminal window open while you work):
   ```bash
   cd pos-system
   PRINTER_QUEUE=LQ310_RAW ALLOWED_ORIGINS=https://pos.dayzsolutions.com npm run print-agent
   ```
   `ALLOWED_ORIGINS` is the address of your POS website (comma-separate several). The agent
   only accepts print jobs from those sites and only listens on this computer.

Then, after a sale, **Print Invoice** opens the text invoice and prints it automatically.
Use **Chrome**: it asks once for permission to talk to the local print agent (allow it).
Safari blocks websites from talking to local programs, so use **Download .prn** there and
print the file with `lp -d LQ310_RAW -o raw INV-....prn`.

### Loading the paper

Fit the fan-fold on the tractors and align the top of a form with the print head
(tear-off position). Each invoice starts one line below the top of the form and ends with a
form feed, so the next form lines up on its own.

### Adjusting the layout

Defaults live in `TEXT_INVOICE_DEFAULTS` in `src/lib/escp-invoice.ts`:

| Setting | Default | Meaning |
| :--- | :--- | :--- |
| `typeface` | `1` | Built-in font: 0 Roman, 1 Sans Serif, 2 Courier, 3 Prestige |
| `cols` | `92` | Characters per line at 12 cpi (the LQ-310 prints up to 96 / 8.0 in) |
| `leftMargin` | `0` | Columns to shift everything right if the text sits too close to the tractor holes |
| `doubleStrike` | `false` | Print each line twice for a darker carbon copy |
| `formLines` / `usableLines` | `33` / `31` | Lines per 5.5 in form / lines of content per form |

The graphics invoice (`/sales/<id>/invoice`) is still available as a fallback from the
text invoice page.

---

## Role Permissions & Security

| Action / Resource | Store Owner | Cashier |
| :--- | :---: | :---: |
| Point of Sale Checkout (`/checkout`) | Yes | Yes |
| Barcode & Part Number Search | Yes | Yes |
| View Stock on Hand | Yes | Yes |
| View Own Completed Sales (`/sales`) | Yes | Yes (Today only) |
| View All Historical Sales & Reprints | Yes | No |
| Cost Prices & Profit Margins | Yes | Hidden |
| Void Completed Sales | Yes (Reason required) | Forbidden |
| Delete Sales (permanent) | Yes (type the receipt number to confirm) | Forbidden |
| Delete customers (one with bills or payments is made inactive instead) | Yes | Forbidden |
| Manual Stock Adjustments (`/inventory`) | Yes | Forbidden |
| Product Catalog Management (`/products`) | Yes | Forbidden |
| Financial Reports & CSV Export (`/reports`) | Yes | Forbidden (Redirected) |
| Store Settings (`/settings`) | Yes | Forbidden |
| Staff Account Provisioning (`/users`) | Yes | Forbidden |
| Activity log (`/activity`) | Super admin only | Forbidden |

### Activity log (super admin)

Every change is written to an activity log, newest first: who did it, when, from which IP address, and what happened. That covers sales, voids, deleted bills, returns, cheque status, cash-ups, stock adjustments and stock-takes, products (edits show each field before → after, e.g. a price), CSV imports, customers and their payments, suppliers, invoices, payments and returns, offline bills sent from a till, settings and staff changes, plus sign-ins, sign-outs and failed sign-ins. Searching, viewing pages and printing are not logged.

Only a **super admin** can read it, at **Activity log** in the sidebar. This is the developer's own login, not the shop owner's:

```bash
npm run create-superadmin -- --email you@example.com --name "Your Name"
```

It prints a password once (change it at first sign-in). A super admin can do everything an owner can, can also add owners on the Staff page (**Add Owner**; the shop owner only sees **Add Cashier**), is left out of the Staff page, and the shop owner cannot deactivate it or reset its password. Run the same command again to reset a forgotten super admin password.

Each change adds one small row (about a millisecond on a save; pages that only read are not affected). Entries older than a year are deleted automatically. `npm run db:clear-shop-data` leaves the log alone.
