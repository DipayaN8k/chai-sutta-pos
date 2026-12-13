# How to create users

There are four staff logins. Customers need none.

| Role | Created by | How |
| --- | --- | --- |
| [Superuser](#1-superuser) | Whoever runs the server | A command, once |
| [Manager](#2-manager) | Superuser | **Users** screen |
| [Cashier](#3-cashier) | Superuser | **Users** screen |
| [Kitchen](#4-kitchen) | Superuser | **Users** screen |

**Rules for every login**

- Username: 3 to 30 letters, numbers, dots, dashes or underscores.
- Password: at least 10 characters.
- Give each person their own login, so the records show who did what.

The staff screen is at `/staff`, for example `http://localhost:3000/staff`.

## 1. Superuser

Create this one first. It is made on the computer that runs the app, in the project folder:

```powershell
npm run staff -- owner owner
```

The first `owner` is the username (choose any). The second is the role and must be `owner`.
Type the password twice; it is not shown while you type.

Then:

1. Open `/staff` and log in.
2. Open **Account**, then **Create codes** under Recovery codes.
3. Write the codes down and keep them offline. Each one resets a forgotten password once.

**Optional second lock.** To also require a 6-digit code from an authenticator app, run this
instead and scan the QR it shows:

```powershell
node --env-file-if-exists=.env scripts/create-staff.js owner owner --2fa
```

## 2. Manager

Can change the menu, prices and stock, set opening and closing times, see the sales dashboard,
and step in on any order.

1. Log in as the superuser and open **Users**.
2. Enter a **Username**, for example `priya`.
3. Enter a **Temporary password**.
4. Choose the role **Manager** and tap **Add user**.
5. Give the username and temporary password to the person.

## 3. Cashier

Verifies payments, forwards orders to the kitchen and marks them collected.

1. Log in as the superuser and open **Users**.
2. Enter a **Username**, for example `rahul`.
3. Enter a **Temporary password**.
4. Choose the role **Cashier** and tap **Add user**.
5. Give the username and temporary password to the person.

## 4. Kitchen

Sees what to cook, without prices, and marks orders ready.

1. Log in as the superuser and open **Users**.
2. Enter a **Username**, for example `kitchen1`.
3. Enter a **Temporary password**.
4. Choose the role **Kitchen** and tap **Add user**.
5. Give the username and temporary password to the person.

## First login (manager, cashier and kitchen)

1. Open `/staff` and log in with the temporary password.
2. On **Choose your password**, enter the temporary password, then a new one twice.
3. Tap **Save password**. The screens for that role appear.

## Later changes

| Need | What to do |
| --- | --- |
| Change your own password | **Account** tab |
| Manager, cashier or kitchen forgot it | Superuser opens **Users**, taps **Reset password** and sets a temporary one |
| Someone leaves | Superuser opens **Users** and taps **Remove**. They are logged out at once |
| Change someone's role | Remove the login, then add it again with the new role |
| Superuser forgot it | **Forgot your password?** on the login screen, with a recovery code |
| No recovery code left | Run the superuser command again with the same username |

Five wrong passwords lock that login for 15 minutes.

## Creating any role from the server

The same command makes the other roles too. The password is then permanent: the person is not
asked to change it.

```powershell
npm run staff -- priya manager
```

```powershell
npm run staff -- rahul cashier
```

```powershell
npm run staff -- kitchen1 kitchen
```

## Test logins (your own computer only)

```powershell
node --env-file=data/dev.env scripts/dev-logins.js
```

This creates `dev-owner`, `dev-manager`, `dev-cashier` and `dev-kitchen` in the test database
and writes their passwords to `data/dev-logins.txt`. It refuses to run in production. Never use
these on the live server.
