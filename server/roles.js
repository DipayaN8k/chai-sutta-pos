// Who may do what. The server checks these; the screens only follow them.
//   owner    superuser: everything, including staff logins
//   manager  menu, stock, opening hours, sales figures, and can step in on any order
//   cashier  checks payment, sends the order to the kitchen, hands it over
//   kitchen  sees what to cook and marks it ready
export const ROLES = ['owner', 'manager', 'cashier', 'kitchen']
export const STAFF_ROLES = ['manager', 'cashier', 'kitchen'] // the ones the owner can create
export const MANAGERS = ['owner', 'manager']
export const PAYMENT = ['owner', 'manager', 'cashier']
export const COOKING = ['owner', 'manager', 'kitchen']
