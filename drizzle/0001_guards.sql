-- Database-level guards. The app enforces these too; these catch anything that bypasses the app
-- (a script, a manual SQL fix, a future bug).

-- 1. Locked periods and invoiced time can't be changed.
CREATE OR REPLACE FUNCTION numero_guard_time_entries() RETURNS trigger AS $$
DECLARE
  lock_d date;
BEGIN
  SELECT lock_date INTO lock_d FROM settings WHERE id = 1;
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    IF OLD.invoice_ref IS NOT NULL THEN
      -- Allow nothing on invoiced rows, except clearing the ref via a deliberate admin script that
      -- sets numero.allow_invoiced_edit = 'on' for its own transaction.
      IF coalesce(current_setting('numero.allow_invoiced_edit', true), 'off') <> 'on' THEN
        RAISE EXCEPTION 'Invoiced time can''t be changed' USING ERRCODE = 'NLOCK';
      END IF;
    END IF;
    IF lock_d IS NOT NULL AND OLD.date <= lock_d THEN
      -- Setting the invoice ref on locked time is the one change allowed (Xero sync).
      IF NOT (TG_OP = 'UPDATE' AND OLD.invoice_ref IS NULL AND NEW.invoice_ref IS NOT NULL
              AND (to_jsonb(OLD) - 'invoice_ref' - 'updated_at') = (to_jsonb(NEW) - 'invoice_ref' - 'updated_at')) THEN
        RAISE EXCEPTION 'Time up to % is locked', lock_d USING ERRCODE = 'NLOCK';
      END IF;
    END IF;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    IF lock_d IS NOT NULL AND NEW.date <= lock_d AND TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'Time up to % is locked', lock_d USING ERRCODE = 'NLOCK';
    END IF;
    IF TG_OP = 'UPDATE' AND lock_d IS NOT NULL AND NEW.date <= lock_d AND NEW.date <> OLD.date THEN
      RAISE EXCEPTION 'Time up to % is locked', lock_d USING ERRCODE = 'NLOCK';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER time_entries_guard
  BEFORE INSERT OR UPDATE OR DELETE ON time_entries
  FOR EACH ROW EXECUTE FUNCTION numero_guard_time_entries();
--> statement-breakpoint

-- 2. The audit log is append-only.
CREATE OR REPLACE FUNCTION numero_audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The audit log is append-only' USING ERRCODE = 'NLOCK';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION numero_audit_append_only();
--> statement-breakpoint

-- 3. A task's milestone must belong to the same project; a milestone's parent too.
CREATE OR REPLACE FUNCTION numero_guard_task_milestone() RETURNS trigger AS $$
BEGIN
  IF NEW.milestone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM milestones m WHERE m.id = NEW.milestone_id AND m.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Milestone belongs to a different project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER tasks_milestone_same_project
  BEFORE INSERT OR UPDATE OF milestone_id, project_id ON tasks
  FOR EACH ROW EXECUTE FUNCTION numero_guard_task_milestone();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION numero_guard_milestone_parent() RETURNS trigger AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM milestones m WHERE m.id = NEW.parent_id AND m.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Parent milestone belongs to a different project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER milestones_parent_same_project
  BEFORE INSERT OR UPDATE OF parent_id, project_id ON milestones
  FOR EACH ROW EXECUTE FUNCTION numero_guard_milestone_parent();
--> statement-breakpoint

-- 4. Time entries must reference a task in the same project.
CREATE OR REPLACE FUNCTION numero_guard_time_task() RETURNS trigger AS $$
BEGIN
  IF NEW.task_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tasks t WHERE t.id = NEW.task_id AND t.project_id = NEW.project_id
  ) THEN
    RAISE EXCEPTION 'Task belongs to a different project' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER time_entries_task_same_project
  BEFORE INSERT OR UPDATE OF task_id, project_id ON time_entries
  FOR EACH ROW EXECUTE FUNCTION numero_guard_time_task();
--> statement-breakpoint

-- 5. Settings always has its single row.
INSERT INTO settings (id) VALUES (1) ON CONFLICT DO NOTHING;
