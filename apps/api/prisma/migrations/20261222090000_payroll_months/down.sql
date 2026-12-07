-- Run by hand only, to undo 20261222090000_payroll_months. Drops what was frozen.
DROP TABLE IF EXISTS "public"."payroll_month_lump_sums";
DROP TABLE IF EXISTS "public"."payroll_month_lines";
DROP TABLE IF EXISTS "public"."payroll_months";
DROP FUNCTION IF EXISTS "public"."payroll_month_frozen"();
