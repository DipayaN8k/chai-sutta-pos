# Architecture

QR ordering with token numbers for Chai Sutta Chronicles: who does what, how an order moves,
and how the system is put together.

## Order flow

```mermaid
flowchart TB
  subgraph CUSTOMER["Customer"]
    C1["Scan the QR"] --> C2["Menu, add to cart"] --> C3["Confirm order<br/>(temporary token)"] --> C4["Pay: UPI QR / Google Pay<br/>or at the counter"]
    C5["Takes the order"]
  end

  subgraph CASHIER["Cashier"]
    S1["Order arrives<br/>under Payments"] --> S2["Verifies payment<br/>by hand"] --> S3["Forwards the order to the kitchen<br/>and prints the bill"]
    S4["Calls the token,<br/>hands over, taps Collected"]
    S0["Or takes the order at the counter:<br/>New order, taps the items,<br/>shows the token and payment QR"]
  end

  subgraph KITCHEN["Kitchen"]
    K1["Sees what to cook"] --> K2["Prepares and<br/>taps Mark ready"]
  end

  C3 --> S1
  S0 --> S2
  C4 -. "shows payment and token" .-> S2
  S3 --> K1
  K2 -- "ready" --> S4
  K2 -. "alert on phone" .-> C5
  S4 --> C5

  classDef customer stroke:#d32f2f,stroke-width:2px
  classDef cashier stroke:#0288d1,stroke-width:2px
  classDef kitchen stroke:#8e24aa,stroke-width:2px
  class C1,C2,C3,C4,C5 customer
  class S0,S1,S2,S3,S4 cashier
  class K1,K2 kitchen
```

A customer can order on their own phone **or** have the cashier enter it at the counter. Both become the same kind of order, so payment, kitchen, bill and sales work the same way. A counter order belongs to no phone, so no customer can see or change it.

The app never sees the money. A person checks it on the soundbox or the café's UPI app.

## Order states

```mermaid
stateDiagram-v2
  direction TB
  [*] --> AwaitingPayment: customer confirms
  AwaitingPayment --> Cooking: cashier confirms payment
  Cooking --> Ready: kitchen marks ready
  Ready --> Collected: cashier hands over
  Collected --> [*]
  AwaitingPayment --> Expired: unpaid for 15 minutes
  Expired --> Cooking: paid late, within 3 hours
  AwaitingPayment --> Cancelled: customer or cashier
  Cooking --> Cancelled: manager only
  Ready --> Cancelled: manager only
```

## Roles

```mermaid
flowchart TB
  subgraph SUPERUSER["Superuser (owner)"]
    U["Creates and removes staff accounts,<br/>resets their passwords"]
    subgraph MANAGER["Manager"]
      M1["Opening and closing times"]
      M2["New dishes, prices, stock"]
      M3["Sales dashboard and reports"]
    end
  end
  CASHIER["Cashier<br/>payments, forwarding, handover"]
  KITCHEN["Kitchen<br/>cooking, mark ready"]
  MANAGER -. "can step in" .-> CASHIER
  MANAGER -. "can step in" .-> KITCHEN
```

The superuser can do everything a manager can.

| Action | Customer | Kitchen | Cashier | Manager | Superuser |
| --- | :---: | :---: | :---: | :---: | :---: |
| Order and pay (own phone) | ✓ | | | | |
| Take an order at the counter for a customer | | | ✓ | ✓ | ✓ |
| Cancel an unpaid order | own only | | ✓ | ✓ | ✓ |
| Confirm payment, send to kitchen | | | ✓ | ✓ | ✓ |
| Print the bill (token, tax, charges) | | | ✓ | ✓ | ✓ |
| See what to cook | | ✓ (no prices) | view | ✓ | ✓ |
| Mark ready | | ✓ | | ✓ | ✓ |
| Mark collected | | | ✓ | ✓ | ✓ |
| Cancel a paid order (no automatic refund) | | | | ✓ | ✓ |
| Menu, prices, stock, New badges | | | | ✓ | ✓ |
| Hot-item rules, sales per dish | | | | ✓ | ✓ |
| Opening hours, pause ordering | | | | ✓ | ✓ |
| Tax rate, extra charges, receipt details | | | | ✓ | ✓ |
| Sales dashboard, spreadsheets, ordering QR | | | | ✓ | ✓ |
| Create and remove staff, reset passwords | | | | | ✓ |
| Change own password | | ✓ | ✓ | ✓ | ✓ |

## System

```mermaid
flowchart LR
  PHONE["Customer phone<br/>menu, payment, token"]
  STAFF["Staff screens<br/>/staff, tabs depend on role"]
  subgraph SERVER["Node server (Express)"]
    API["API: checks the role<br/>on every action"]
    LIVE["Live updates"]
    JOBS["Automations:<br/>expiry, stock reset, reports"]
  end
  DB[("SQLite file")]
  FILES["Excel reports"]
  PUSH["Browser push service<br/>(ready alerts)"]
  UPI["UPI app and bank<br/>(outside the system)"]

  PHONE <--> API
  STAFF <--> API
  LIVE --> PHONE
  LIVE --> STAFF
  API <--> DB
  JOBS --> DB
  JOBS --> FILES
  API --> PUSH --> PHONE
  PHONE -. "pays" .-> UPI
```

| Part | Where in the code |
| --- | --- |
| Customer and staff screens (React) | `client/src/` |
| Routes and security | `server/app.js`, `server/security.js`, `server/roles.js` |
| Orders, menu, users | `server/orders.js`, `server/menu.js`, `server/users.js` |
| Hours, stock reset, reports | `server/schedule.js`, `server/reports.js` |
| Database schema | `server/db.js` |

See [HOW_TO_CREATE_USERS.MD](HOW_TO_CREATE_USERS.MD) to set up logins, and [README.md](README.md)
to run the app.
