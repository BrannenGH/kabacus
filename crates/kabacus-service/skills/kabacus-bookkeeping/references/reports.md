# Reports, reconciling, and account changes

Every report counts every transaction and gives amounts as
decimal strings in the books' commodity. Periods are `from`..`to`,
inclusive, `YYYY-MM-DD`; `interval` is `none`, `month`, `quarter` or
`year`. `exclude` takes kinds (`receivable`) or account prefixes
(`expenses:reimbursable`).

## Which report

| Question | Tool |
|---|---|
| What came in, what went out, what was left | `income_statement` |
| What we own and owe; net worth | `balance_sheet` |
| Where the money went | `category_breakdown` (`compare_previous` for the change) |
| How spendable money moved over time | `cash_on_hand_history` |
| Why liquid cash changed this month | `cash_flow` |
| What was fronted for others, and what came back | `receivables_activity` |
| One account or category's total | `get_balance` |

## Loan principal: equity conversion

The income statement counts income and expenses on the transaction date.
Loan interest belongs in expenses. Net income equals income minus expenses.
Use `equity_conversion: true` for a separate breakdown of loan principal
with `net_after_conversion`. Add `non-liquid` to `conversion_kinds` to
include investment accounts in that breakdown.

**Shared loan payments.** The loan account records only what the lender
actually applied: principal payments reduce the debt, and interest accrued
onto the loan increases it. Keep it in agreement with the lender's statement
so `reconcile` can match. Interest paid as part of a payment is an expense,
not a reduction of principal.

A co-owner's share is a debit to their receivable and a credit to the
payment's expense category; it does not change the loan. Their repayment
is a credit to the receivable and a debit to checking. A tenant's rent is
income: debit checking and credit rental income when received, or debit
their receivable and credit rental income when booking rent owed, then
clear the receivable when paid. Rent does not pay down the loan.

For example, a 380.00 principal payment reduces the loan by 380.00 and
leaves 380.00 of conversion, even if a co-owner owes a 190.00 share. Book
that share separately as a 190.00 debit to their receivable and a 190.00
credit to the payment's expense category; it remains owed until repaid.

## Cash flow

`cash_flow(from, to)` bridges the liquid cash balance before `from` to
the balance at the end of `to`. Cash includes money, funds and card
reserves. Transfers between these accounts have zero effect. The
`statement` rows show net income, operating adjustments, investing and
financing. For each commodity, the cash amounts in the lines add up to
the change. The `commodity_exchange` line shows the amount paid (negative)
or received (positive) in that commodity. Fees have their own expense line.
The closing balance equals `liquid` on the balance sheet.

The `lines` field provides counter-postings grouped by kind or account.
Use `include_transactions` for the transactions behind each line and
`exclude` to calculate `change_excluding` without selected lines.

`search_transactions(cash_effect: "nonzero")` finds the transactions that
move free money; `"zero"` the rest.

## Reconciling with a statement

`reconcile(account, balance, date)` compares the account's balance at the
end of `date` with the statement's `balance` (as booked: negative for what
is owed on a card or loan; a money account's inclusive balance, funds and
reserves included). It returns `ledger_balance`, `statement_balance`,
`difference` (ledger minus statement) and `status`.

- `mode: "check"` (default) writes nothing. On a `mismatch` it suggests sets
  of up to three uncleared transactions that add up to the difference (in
  the books, not yet at the bank), and `later_transactions` that would
  explain it if they were dated by the statement. Show these to the user;
  a missing transaction is the usual cause: record it, then check again.
- `mode: "assert"` writes a balance assertion on `date`, tagged
  `reconciled`, so a later change that breaks the agreement is refused. It
  is refused itself (`reconcile_mismatch`) unless the balances match within
  `tolerance`. `mark_cleared: true` also marks the account's postings up to
  `date` cleared.
- `mode: "adjust"` posts the difference to `equity:adjustments` first. Only
  with the user's explicit yes, and `confirm_adjust: true`.

Writing modes take `head` and dry-run first, like every write.

## Renaming and removing accounts

Both are rewrites: listed only with `ledger-rewrite`, dry-run first, then
committed with `dry_run: false`.

- `rename_account(from, to)` renames the account and everything under it
  everywhere: declarations, postings, balance assertions and tag values.
  The preview gives the number of references changed, how many
  transactions, and three samples. `to` must not exist; `merge: true` merges
  into an existing account of the same kind. A new path that changes an
  account's kind (a reserve renamed out of its bank account, say) is
  refused unless `allow_kind_change: true`; tell the user what changes.
- `remove_account(account)` removes a declaration made by mistake. If
  anything still uses it, it's refused with `account_in_use` and how many
  postings, assertions, directives and sub-accounts do.
