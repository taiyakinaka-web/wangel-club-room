"""共有版の会計制約を架空のデータとメモリー内SQLiteで検証する。"""
import sqlite3
import unittest
from pathlib import Path
from uuid import uuid4


MIGRATION = Path(__file__).resolve().parents[1] / 'migrations' / '0002_finance.sql'
OPEN = '2020-04-01'
DAY = '2020-04-10'
NEXT = '2020-04-11'


class FinanceDatabaseTest(unittest.TestCase):
    def setUp(self):
        self.uri = f'file:finance-{uuid4().hex}?mode=memory&cache=shared'
        self.db = self.connect()
        self.db.execute('CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,active INTEGER,finance INTEGER)')
        self.db.executemany('INSERT INTO users VALUES (?,?,?,?)', [
            ('accountant', '架空会計', 1, 1), ('member-a', '架空部員A', 1, 0),
            ('member-b', '架空部員B', 1, 0), ('former', '架空の退部員', 0, 0),
        ])
        # The deployment splitter must keep each CREATE TRIGGER together.
        for statement in MIGRATION.read_text(encoding='utf-8').split('-- statement-breakpoint'):
            if statement.strip():
                self.db.execute(statement)

    def connect(self):
        db = sqlite3.connect(self.uri, uri=True, isolation_level=None)
        db.execute('PRAGMA foreign_keys=ON')
        self.addCleanup(db.close)
        return db

    def place(self, name, kind, amount=0, owner=None):
        return self.db.execute(
            'INSERT INTO fund_places(name,kind,owner_id,opened,opening_amount,actor) VALUES(?,?,?,?,?,?)',
            (name, kind, owner, OPEN, amount, 'accountant')).lastrowid

    def invoice(self, member='member-a', year=2020, individual_amount=None):
        kind = 'annual' if individual_amount is None else 'individual'
        return self.db.execute('INSERT INTO fee_invoices(member_id,year,kind,title,amount,due,actor) '
                               'VALUES(?,?,?,?,?,?,?)',
                               (member, year, kind, '架空請求', individual_amount or 2000,
                                DAY, 'accountant')).lastrowid

    def entry(self, kind, amount, src=None, dst=None, invoice=None, day=DAY, db=None):
        return (db or self.db).execute(
            'INSERT INTO fund_entries(day,amount,kind,src,dst,memo,actor,invoice_id) VALUES(?,?,?,?,?,?,?,?)',
            (day, amount, kind, src, dst, '架空記録', 'accountant', invoice)).lastrowid

    def balances(self):
        return dict(self.db.execute('SELECT id,balance FROM fund_balances'))

    def remaining(self, db=None):
        return dict((db or self.db).execute('SELECT id,remaining FROM fee_balances'))

    def report(self, amount, place=None, member='member-a'):
        return self.db.execute('INSERT INTO expense_reports(member_id,day,amount,purpose,place_id) '
                               'VALUES(?,?,?,?,?)', (member, DAY, amount, '架空備品', place)).lastrowid

    def review(self, report, state):
        self.db.execute('UPDATE expense_reports SET status=?,reviewed_by=?,reviewed_day=? WHERE id=?',
                        (state, 'accountant', NEXT, report))

    def payout(self, report, src, day=NEXT, db=None):
        (db or self.db).execute("UPDATE expense_reports SET status='paid',payout_src=?,payout_day=?,payout_by=? "
                                'WHERE id=?', (src, day, 'accountant', report))

    def correct(self, entry, target=None, day=NEXT, db=None):
        (db or self.db).execute('INSERT INTO fee_corrections(payment_id,day,reason,actor,target_invoice) '
                                'VALUES(?,?,?,?,?)', (entry, day, '照合して訂正', 'accountant', target))

    def test_purchase_and_cash_return(self):
        bank = self.place('架空口座', 'bank', 80000)
        cash = self.place('架空金庫', 'cash', 20000)
        wallet = self.place('架空部員預かり', 'member', owner='member-a')
        self.entry('transfer', 5000, cash, wallet)
        self.assertEqual(self.balances(), {bank: 80000, cash: 15000, wallet: 5000})
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'expense_owner'):
            self.report(3200, wallet, 'member-b')
        report = self.report(3200, wallet)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'expense_state'):
            self.review(report, 'approved')
        self.review(report, 'booked')
        self.assertEqual(self.balances()[wallet], 1800)
        self.assertEqual(sum(self.balances().values()), 96800)
        for operation in [lambda: self.review(report, 'booked'), lambda: self.payout(report, bank)]:
            with self.assertRaisesRegex(sqlite3.IntegrityError, 'expense_state'):
                operation()
        self.entry('transfer', 1800, wallet, cash, day=NEXT)
        self.assertEqual(self.balances(), {bank: 80000, cash: 16800, wallet: 0})

    def test_yearly_fees_partial_payment_and_contact(self):
        cash = self.place('架空金庫', 'cash')
        bank = self.place('架空口座', 'bank')
        first = self.invoice()
        with self.assertRaises(sqlite3.IntegrityError):
            self.invoice()
        second_year = self.invoice(year=2021)
        self.assertEqual(sum(self.balances().values()), 0)
        self.entry('payment', 1000, dst=cash, invoice=first)
        self.assertEqual(self.remaining(), {first: 1000, second_year: 2000})
        past_due = self.db.execute('SELECT member_id FROM fee_balances WHERE year=2020 AND due<? AND remaining>0',
                                   (NEXT,)).fetchall()
        self.assertEqual(past_due, [('member-a',)])
        contact = "INSERT INTO fee_contacts(invoice_id,day,note,actor) VALUES(?,?,'本人連絡済','accountant')"
        self.db.execute(contact, (first, NEXT))
        self.entry('payment', 1000, dst=bank, invoice=first)
        self.assertEqual(self.remaining(), {first: 0, second_year: 2000})
        self.assertEqual(self.balances(), {cash: 1000, bank: 1000})
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'invoice_complete'):
            self.db.execute(contact, (first, NEXT))
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM fee_contacts').fetchone(), (1,))
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'member_inactive'):
            self.invoice('former')

    def test_competing_partial_payments_after_same_read(self):
        cash = self.place('架空金庫', 'cash')
        invoice = self.invoice()
        # D1 serializes writes. Both clients can still have seen the same old balance.
        other = self.connect()
        self.assertEqual(self.remaining()[invoice], 2000)
        self.assertEqual(self.remaining(other)[invoice], 2000)
        self.entry('payment', 1500, dst=cash, invoice=invoice)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'payment_amount'):
            self.entry('payment', 1500, dst=cash, invoice=invoice, db=other)
        self.assertEqual(self.remaining()[invoice], 500)
        self.assertEqual(self.balances()[cash], 1500)

    def test_finance_role_checked_again_at_write(self):
        cash = self.place('架空金庫', 'cash', 1000)
        invoice = self.invoice()
        original = self.entry('payment', 500, dst=cash, invoice=invoice)
        expense = self.report(100)
        approved = self.report(200)
        self.review(approved, 'approved')
        settings = self.connect()
        for active, finance in [(1, 0), (0, 1)]:
            settings.execute("UPDATE users SET active=?,finance=? WHERE id='accountant'", (active, finance))
            operations = [
                ('入金', lambda: self.entry('payment', 50, dst=cash, invoice=invoice)),
                ('支出', lambda: self.entry('spend', 50, src=cash)),
                ('保管先登録', lambda: self.place('別の架空金庫', 'cash')),
                ('個別請求', lambda: self.invoice('member-b', individual_amount=100)),
                ('確認履歴', lambda: self.db.execute(
                    "INSERT INTO fee_contacts(invoice_id,day,note,actor) VALUES(?,?,'確認','accountant')",
                    (invoice, NEXT))),
                ('申請の確認', lambda: self.review(expense, 'approved')),
                ('払戻し', lambda: self.payout(approved, cash)),
                ('誤入金の取消', lambda: self.correct(original)),
            ]
            for label, write in operations:
                with self.subTest(active=active, finance=finance, operation=label):
                    with self.assertRaisesRegex(sqlite3.IntegrityError, 'finance_permission'):
                        write()
        self.assertEqual(self.balances(), {cash: 1500})
        self.assertEqual(self.remaining(), {invoice: 1500})
        self.assertEqual(dict(self.db.execute('SELECT id,status FROM expense_reports')),
                         {expense: 'pending', approved: 'approved'})

    def test_reimburse_once_and_rollback_failed_approval(self):
        cash = self.place('架空金庫', 'cash', 1500)
        wallet = self.place('部員預かり', 'member', owner='member-a')
        expense = self.report(1500)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'expense_state'):
            self.payout(expense, cash)
        self.review(expense, 'approved')
        self.assertEqual(self.balances()[cash], 1500)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'payout_source'):
            self.payout(expense, wallet)
        self.payout(expense, cash)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'expense_state'):
            self.payout(expense, cash, db=self.connect())
        self.assertEqual(self.balances()[cash], 0)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM fund_entries WHERE report_id=?',
                                         (expense,)).fetchone(), (1,))
        other_expense = self.report(10, wallet)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'fund_short'):
            self.review(other_expense, 'booked')
        self.assertEqual(self.db.execute('SELECT status FROM expense_reports WHERE id=?',
                                         (other_expense,)).fetchone(), ('pending',))
        self.review(other_expense, 'rejected')
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'expense_state'):
            self.review(other_expense, 'booked')

    def test_cancel_then_record_correct_payment(self):
        cash = self.place('架空金庫', 'cash')
        wrong = self.invoice()
        target = self.invoice('member-b')
        payment = self.entry('payment', 1000, dst=cash, invoice=wrong)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'correction_invalid'):
            self.correct(payment, target, day=OPEN)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'correction_invalid'):
            self.correct(payment, wrong)
        self.correct(payment)
        self.assertEqual(self.remaining(), {wrong: 2000, target: 2000})
        self.assertEqual(self.balances()[cash], 0)
        with self.assertRaises(sqlite3.IntegrityError):
            self.correct(payment, db=self.connect())
        self.assertEqual(self.db.execute('SELECT kind,amount FROM fund_entries ORDER BY id').fetchall(),
                         [('payment', 1000), ('cancel', 1000)])
        self.entry('payment', 1000, dst=cash, invoice=target)
        self.assertEqual(self.remaining(), {wrong: 2000, target: 1000})
        self.assertEqual(self.balances()[cash], 1000)

    def test_atomic_reallocation_even_when_cash_has_been_spent(self):
        cash = self.place('架空金庫', 'cash')
        wrong = self.invoice()
        target = self.invoice('member-b')
        too_small = self.invoice('member-b', individual_amount=500)
        payment = self.entry('payment', 2000, dst=cash, invoice=wrong)
        self.entry('spend', 2000, src=cash, day=NEXT)
        for dest, reason in [(None, 'fund_short'), (too_small, 'payment_amount')]:
            with self.assertRaisesRegex(sqlite3.IntegrityError, reason):
                self.correct(payment, dest)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM fee_corrections').fetchone(), (0,))
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM fund_entries').fetchone(), (2,))
        self.correct(payment, target)
        self.assertEqual(self.remaining(), {wrong: 2000, target: 0, too_small: 500})
        self.assertEqual(self.balances()[cash], 0)
        corrected = self.db.execute('SELECT kind,invoice_id,original_id FROM fund_entries '
                                    'WHERE original_id=? ORDER BY id', (payment,)).fetchall()
        self.assertEqual(corrected, [('payment', target, payment), ('cancel', wrong, payment)])

    def test_historical_balance_and_booking_dates(self):
        cash = self.place('架空金庫', 'cash', 2000)
        self.entry('spend', 1900, src=cash)
        self.entry('income', 3000, dst=cash, day=NEXT)
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'fund_short'):
            self.entry('spend', 150, src=cash, day=OPEN)
        for day in ['1999-01-01', '9999-12-30']:
            with self.assertRaisesRegex(sqlite3.IntegrityError, 'fund_day'):
                self.entry('income', 100, dst=cash, day=day)
        self.entry('spend', 100, src=cash, day=OPEN)
        self.assertEqual(self.balances()[cash], 3000)


if __name__ == '__main__':
    unittest.main()
