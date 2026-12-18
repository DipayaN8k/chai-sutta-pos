# Chai Sutta Chronicles POS
QR ordering with token numbers. React screens, Node server, SQLite database.

Customer orders, gets a temporary token, pays by UPI or at the counter. The manager checks
the money and enables the token. The kitchen marks it ready, and the customer's phone alerts.

- [Architecture](Architecture.MD): order flow, roles and how the parts fit
- [How to create users](HOW_TO_CREATE_USERS.MD)

## Run it

Needs Node 22.13 or newer.

```powershell
npm install
npm run build
Copy-Item .env.example .env   # then edit .env
npm run staff -- owner owner
npm start
```

Customers: `http://localhost:3000` · Staff: `http://localhost:3000/staff`

## Logins

| Role | Can do |
| --- | --- |
| owner | Everything, plus add and remove staff on the **Users** screen |
| manager | Menu, stock, opening hours, **Billing** settings and the sales **Dashboard**; can step in on any order |
| cashier | **Take orders at the counter**, check payment, send the order to the kitchen, **print the bill**, mark it collected |
| kitchen | See what to cook (no prices) and mark it ready |

The owner is created on the server with the command above, and everyone else on the **Users**
screen. To reset a forgotten owner password, run the same command again. For an extra
6-digit authenticator code on an account (optional), run:

```powershell
node --env-file-if-exists=.env scripts/create-staff.js owner owner --2fa
```

## Passwords and recovery

Passwords are stored as salted scrypt hashes (`scrypt$32768$8$3$salt$key`), never as text.
No email addresses are stored, so there is no email reset.

| Situation | What to do |
| --- | --- |
| Change your own password | **Account** tab. Other devices are logged out |
| Manager or kitchen forgot theirs | Owner uses **Reset password** on the **Users** screen. The person then chooses their own |
| Owner forgot theirs | **Forgot your password?** on the login screen, with a recovery code |
| Owner has no recovery code | Run `npm run staff -- <name> owner` on the server |

The owner should create recovery codes on the **Account** tab on the first day and keep them
offline. Each works once, and also removes a lost authenticator code.

## Ready alerts

After ordering, a customer can tap **Notify me when ready**. The alert then arrives even with
the page closed (Web Push). The server makes its own signing keys on first start and keeps them
in the database; no account or fee is needed.

- Needs HTTPS on the live site (`localhost` is fine for testing) and internet on the server.
- iPhone: only if the site is first added to the Home Screen, and the order is placed from there.
- Optional: `PUSH_CONTACT` in `.env`, a web or `mailto:` address sent to the push services.

## Orders at the counter

Customers can still scan the QR and order on their phone. A customer who would rather just tell the
cashier is served from the **New order** tab (cashiers, managers and the owner):

1. The cashier taps the items (add-ons and a kitchen note are supported). Prices, packaging and tax are shown as they will be billed.
2. **Get token and payment QR** makes the order. The screen shows the token in large type, the total and a UPI QR with the amount already filled in, for the customer to scan.
3. When the money shows on the soundbox or the café's UPI app, the cashier taps **Paid by UPI**, **Cash** or **Card**. The order goes to the kitchen and the bill window opens to print.
4. **Change order** cancels the unpaid order and brings its items back to edit. **Next customer** leaves it waiting under Payments (with a **Show payment QR** button) while the cashier serves someone else.

Counter orders are marked with who entered them (`orders.source` = `counter`, `placed_by`) and written to the audit log. They ignore the opening-hours switch, because a person is standing at the counter; the kitchen sees them only after payment is confirmed, like any other order.

## Order lists

- Every staff list shows the **newest order first**.
- The kitchen is asked to confirm before an order is marked **ready**, so a stray tap cannot alert a customer.
- The **Delivered** tab lists, newest first, for example `Token 1 · 2× Black Tea · Delivered at 14:32:10`. For the **kitchen** the tab is called **Ready for Pickup** (and shows `Ready for Pickup at 14:32:10`); it holds the orders it finished cooking, with the time it tapped Mark ready (`orders.ready_at`); it has no prices and does not depend on the cashier. For the **cashier, manager and owner** it holds the orders handed over, with the time the cashier tapped Mark as delivered (`orders.delivered_at`).
- Staff screens show only orders from the **last 24 hours**. Older ones are hidden but stay in the database, so sales figures, reports and bills still include them.

## Bills, tax and extra charges

After the cashier confirms payment, a **bill** is made and the **Print bill** window opens. It shows
the café details, the token number, items, any extra charges, tax and the total. Bills are saved as
JSON in the database (table `bills`), so they never change if prices or tax change later. Today's
bills are on the **Bills** tab, where a lost one can be printed again (marked DUPLICATE).

The owner and managers set the following on the **Billing** tab:

- The tax name and rate (5% to start) and whether to print it as CGST and SGST halves.
- Extra charges, such as packaging: a fixed amount per order or a percent of the food, each with
  an on/off switch and a "taxed" switch.
- The business details on the receipt: name, address, phone, GSTIN, FSSAI number and a footer.

Customers see the charges and tax in their cart, and pay the full amount. Changing the settings
affects new orders only. The receipt is 72 mm wide: choose the printer's 80 mm paper in the print window.

## Last week's sales, Hot and New

The server counts what each dish sold in the last 7 days (paid orders only). On the customer menu, the
best sellers of each category move to the top and carry a **🔥 Hot** badge. The staff **Menu** tab shows
each dish's sales and can order dishes by most sold.

| Setting (Menu tab, "Hot items and New badge rules") | Starts at |
| --- | --- |
| Count the last (days) | 7 |
| Hot after at least (sold) | 3 |
| Hot dishes per category | 3 |
| New badge lasts (days) | 14 |

A dish that is out of stock is never Hot. The owner and managers can switch Hot off.

**New badge:** when adding a dish, "Show as New" is optional (ticked by default, with a number of days).
The badge removes itself when the days are over. **Mark as New** and **Clear New** on a dish work at any time.

## Automation

| What | How it works | Where to change it |
| --- | --- | --- |
| Opening hours | Ordering switches off outside them (default 11:00 to 22:30, India time) | **Hours** tab, owner or manager. "Open now" and "Pause ordering" last until midnight |
| Morning stock reset | Out-of-stock dishes become available at 06:00. Removed dishes stay removed | **Hours** tab |
| Reports | An Excel file for the day is saved 30 minutes after closing, plus week and 2-week files on Sundays and a month file on the last day | **Reports** tab; files are in `data/reports` |

The server must be running for these. After a stop it catches up on the stock reset and on
reports for the last 31 days. Reports are built from the order tables, so there is no second
database.

## Local trial

For a local trial with test data and test logins (written to `data/dev-logins.txt`), create
`data/dev.env` with `DB_PATH=data/dev.db`, then:

```powershell
node --env-file=data/dev.env scripts/dev-logins.js
node --env-file=data/dev.env server/index.js
```

## Other commands

| Command | What it does |
| --- | --- |
| `npm test` | Security, order-flow and automation tests |
| `npm run backup` | Copies the database to `backups/` |
| `npm run staff -- <name> <role>` | Creates a login or resets its password, from the server |
| `npm run menu` | Replaces the database menu with `server/menu-seed.json`, after a backup |

The menu in `server/menu-seed.json` (the takeaway menu) is loaded into an empty database. After
that, change dishes and prices on the staff **Menu** screen. To reload the whole file, stop the
server and run `npm run menu`; this overwrites prices and stock changed on screen.

## Layout

```
server/     API, database, security (app.js has all routes)
client/     React screens (Customer.jsx, Staff.jsx)
scripts/    staff logins, backup, menu loading
test/       API tests
```

## Before going live

- Host with Node, a persistent disk and HTTPS. Run one instance only.
- Set `NODE_ENV=production`, `PUBLIC_ORIGIN`, `TRUST_PROXY` and `UPI_ID`. Set the tax rate on the Billing tab.
- Create the owner login, then add staff on the Users screen. Do not copy `data/dev.db` to the server.
- Test "Open Google Pay" with a small payment on Android and iPhone.
- Schedule `npm run backup` and keep copies off the server.
