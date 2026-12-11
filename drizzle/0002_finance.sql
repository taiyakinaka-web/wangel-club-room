CREATE TABLE fund_places(
 id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE CHECK(length(name) BETWEEN 1 AND 80),
 kind TEXT NOT NULL CHECK(kind IN ('bank','cash','member')), owner_id TEXT REFERENCES users(id),
 opened TEXT NOT NULL, opening_amount INTEGER NOT NULL CHECK(opening_amount BETWEEN 0 AND 9999999999),
 actor TEXT NOT NULL REFERENCES users(id), CHECK((kind='member')=(owner_id IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE fee_invoices(
 id INTEGER PRIMARY KEY, member_id TEXT NOT NULL REFERENCES users(id), year INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('individual','annual')), title TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 9999999999), due TEXT NOT NULL,
 actor TEXT NOT NULL REFERENCES users(id), CHECK(kind<>'annual' OR amount=2000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX annual_fee_once ON fee_invoices(member_id,year) WHERE kind='annual';
--> statement-breakpoint
CREATE TABLE fee_contacts(
 id INTEGER PRIMARY KEY,invoice_id INTEGER NOT NULL REFERENCES fee_invoices(id),day TEXT NOT NULL,
 note TEXT NOT NULL CHECK(length(note) BETWEEN 1 AND 300),actor TEXT NOT NULL REFERENCES users(id)
);
--> statement-breakpoint
CREATE TABLE expense_reports(
 id INTEGER PRIMARY KEY,member_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,
 amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 9999999999),purpose TEXT NOT NULL,
 place_id INTEGER REFERENCES fund_places(id),status TEXT NOT NULL DEFAULT 'pending'
 CHECK(status IN ('pending','approved','paid','booked','rejected')),
 reviewed_by TEXT REFERENCES users(id),reviewed_day TEXT,note TEXT NOT NULL DEFAULT '',
 payout_src INTEGER REFERENCES fund_places(id),payout_day TEXT,payout_by TEXT REFERENCES users(id)
);
--> statement-breakpoint
CREATE TABLE fund_entries(
 id INTEGER PRIMARY KEY,day TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 9999999999),
 kind TEXT NOT NULL CHECK(kind IN ('opening','income','spend','transfer','payment','cancel','purchase','refund')),
 src INTEGER REFERENCES fund_places(id),dst INTEGER REFERENCES fund_places(id),memo TEXT NOT NULL,
 actor TEXT NOT NULL REFERENCES users(id),invoice_id INTEGER REFERENCES fee_invoices(id),
 report_id INTEGER UNIQUE REFERENCES expense_reports(id),original_id INTEGER REFERENCES fund_entries(id),
 CHECK((kind IN ('spend','transfer','purchase','refund','cancel'))=(src IS NOT NULL)),
 CHECK((kind IN ('opening','income','transfer','payment'))=(dst IS NOT NULL)),
 CHECK(src IS NULL OR dst IS NULL OR src<>dst),
 CHECK((kind IN ('payment','cancel'))=(invoice_id IS NOT NULL)),
 CHECK((kind IN ('purchase','refund'))=(report_id IS NOT NULL)),
 CHECK(kind<>'cancel' OR original_id IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX cancel_payment_once ON fund_entries(original_id) WHERE kind='cancel';
--> statement-breakpoint
CREATE INDEX fund_entry_src ON fund_entries(src,day);
--> statement-breakpoint
CREATE INDEX fund_entry_dst ON fund_entries(dst,day);
--> statement-breakpoint
CREATE INDEX fund_entry_invoice ON fund_entries(invoice_id);
--> statement-breakpoint
CREATE INDEX expense_member ON expense_reports(member_id);
--> statement-breakpoint
CREATE TABLE fee_corrections(
 payment_id INTEGER PRIMARY KEY REFERENCES fund_entries(id),day TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 1 AND 300),actor TEXT NOT NULL REFERENCES users(id),
 target_invoice INTEGER REFERENCES fee_invoices(id)
);
--> statement-breakpoint
CREATE VIEW fund_changes AS
 SELECT src AS place,day,-amount AS delta FROM fund_entries WHERE src IS NOT NULL
 UNION ALL SELECT dst,day,amount FROM fund_entries WHERE dst IS NOT NULL;
--> statement-breakpoint
CREATE VIEW fund_balances AS
 SELECT p.*,COALESCE(SUM(c.delta),0) AS balance FROM fund_places p
 LEFT JOIN fund_changes c ON c.place=p.id GROUP BY p.id;
--> statement-breakpoint
CREATE VIEW fee_balances AS
 SELECT i.*,u.name AS member,COALESCE(SUM(CASE WHEN e.kind='cancel' THEN -e.amount ELSE e.amount END),0) AS paid,
 i.amount-COALESCE(SUM(CASE WHEN e.kind='cancel' THEN -e.amount ELSE e.amount END),0) AS remaining
 FROM fee_invoices i JOIN users u ON u.id=i.member_id LEFT JOIN fund_entries e ON e.invoice_id=i.id GROUP BY i.id;
--> statement-breakpoint
CREATE TRIGGER validate_fund_entry BEFORE INSERT ON fund_entries BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND finance=1 AND active=1)
 THEN RAISE(ABORT,'finance_permission') END;
 SELECT CASE WHEN NEW.day>date('now','+9 hours') OR EXISTS(
 SELECT 1 FROM fund_places WHERE id IN (NEW.src,NEW.dst) AND opened>NEW.day)
 THEN RAISE(ABORT,'fund_day') END;
 SELECT CASE WHEN NEW.src IS NOT NULL AND NEW.amount>(
    SELECT MIN(balance) FROM (
        SELECT day,SUM(SUM(delta)) OVER (ORDER BY day) AS balance FROM (
            SELECT day,delta FROM fund_changes WHERE place=NEW.src UNION ALL SELECT NEW.day,0
        ) GROUP BY day
    ) WHERE day>=NEW.day
 ) THEN RAISE(ABORT,'fund_short') END;
 SELECT CASE WHEN NEW.kind='payment' AND
 (NEW.amount>(SELECT remaining FROM fee_balances WHERE id=NEW.invoice_id) OR
 (SELECT kind FROM fund_places WHERE id=NEW.dst)='member')
 THEN RAISE(ABORT,'payment_amount') END;
END;
--> statement-breakpoint
CREATE TRIGGER validate_fund_place BEFORE INSERT ON fund_places BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND finance=1 AND active=1)
 THEN RAISE(ABORT,'finance_permission') END;
 SELECT CASE WHEN NEW.opened>date('now','+9 hours') THEN RAISE(ABORT,'fund_day') END;
 SELECT CASE WHEN NEW.owner_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM users WHERE id=NEW.owner_id AND active=1) THEN RAISE(ABORT,'member_inactive') END;
END;
--> statement-breakpoint
CREATE TRIGGER record_opening AFTER INSERT ON fund_places WHEN NEW.opening_amount>0 BEGIN
 INSERT INTO fund_entries(day,amount,kind,dst,memo,actor)
 VALUES(NEW.opened,NEW.opening_amount,'opening',NEW.id,'運用開始時の実残高',NEW.actor);
END;
--> statement-breakpoint
CREATE TRIGGER check_invoice_person BEFORE INSERT ON fee_invoices BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND finance=1 AND active=1)
 THEN RAISE(ABORT,'finance_permission') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.member_id AND active=1)
 THEN RAISE(ABORT,'member_inactive') END;
END;
--> statement-breakpoint
CREATE TRIGGER check_fee_contact BEFORE INSERT ON fee_contacts BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.actor AND finance=1 AND active=1)
 THEN RAISE(ABORT,'finance_permission') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fee_balances WHERE id=NEW.invoice_id AND remaining>0)
 THEN RAISE(ABORT,'invoice_complete') END;
END;
--> statement-breakpoint
CREATE TRIGGER check_expense_owner BEFORE INSERT ON expense_reports BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.member_id AND active=1)
 THEN RAISE(ABORT,'member_inactive') END;
 SELECT CASE WHEN NEW.place_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM fund_places WHERE id=NEW.place_id AND owner_id=NEW.member_id AND opened<=NEW.day
 ) THEN RAISE(ABORT,'expense_owner') END;
END;
--> statement-breakpoint
CREATE TRIGGER check_expense_transition BEFORE UPDATE ON expense_reports BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=CASE NEW.status WHEN 'paid' THEN NEW.payout_by ELSE NEW.reviewed_by END
 AND finance=1 AND active=1) THEN RAISE(ABORT,'finance_permission') END;
 SELECT CASE WHEN NOT (
   (OLD.status='pending' AND (NEW.status='rejected' OR (NEW.status='approved' AND OLD.place_id IS NULL)
      OR (NEW.status='booked' AND OLD.place_id IS NOT NULL)))
   OR (OLD.status='approved' AND NEW.status='paid' AND OLD.place_id IS NULL)
 ) THEN RAISE(ABORT,'expense_state') END;
 SELECT CASE WHEN NEW.status='paid' AND (NEW.payout_day<NEW.day OR NEW.payout_day IS NULL
 OR NOT EXISTS(SELECT 1 FROM fund_places WHERE id=NEW.payout_src AND kind IN ('bank','cash')))
 THEN RAISE(ABORT,'payout_source') END;
END;
--> statement-breakpoint
CREATE TRIGGER book_expense AFTER UPDATE ON expense_reports WHEN NEW.status IN ('booked','paid') BEGIN
 INSERT INTO fund_entries(day,amount,kind,src,memo,actor,report_id)
 VALUES(CASE NEW.status WHEN 'paid' THEN NEW.payout_day ELSE NEW.day END,NEW.amount,
 CASE NEW.status WHEN 'paid' THEN 'refund' ELSE 'purchase' END,
 COALESCE(NEW.place_id,NEW.payout_src),NEW.purpose,
 CASE NEW.status WHEN 'paid' THEN NEW.payout_by ELSE NEW.reviewed_by END,NEW.id);
END;
--> statement-breakpoint
CREATE TRIGGER apply_fee_correction AFTER INSERT ON fee_corrections BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM fund_entries WHERE id=NEW.payment_id AND kind='payment'
 AND day<=NEW.day AND (NEW.target_invoice IS NULL OR invoice_id<>NEW.target_invoice))
 THEN RAISE(ABORT,'correction_invalid') END;
 INSERT INTO fund_entries(day,amount,kind,dst,memo,actor,invoice_id,original_id)
 SELECT NEW.day,e.amount,'payment',e.dst,'入金 #'||e.id||' から付け替え（元の記帳日 '||e.day||'）',
 NEW.actor,NEW.target_invoice,e.id FROM fund_entries e WHERE e.id=NEW.payment_id AND NEW.target_invoice IS NOT NULL;
 INSERT INTO fund_entries(day,amount,kind,src,memo,actor,invoice_id,original_id)
 SELECT NEW.day,e.amount,'cancel',e.dst,'入金 #'||e.id||' 取消 ／ '||NEW.reason,NEW.actor,e.invoice_id,e.id
 FROM fund_entries e WHERE e.id=NEW.payment_id;
END;
