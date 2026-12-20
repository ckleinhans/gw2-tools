-- Least-privilege roles, as a standalone operator script.
--
-- In the production compose stack this is applied automatically on
-- every start by the one-shot `migrate` service (src/bootstrap.ts:
-- migrations + seed + these roles, passwords from the stack .env).
-- This file is the same grant set for manual use; keep the two in
-- sync. Set passwords out-of-band (ALTER ROLE ... PASSWORD), never
-- in git. Assumes the database is named `gw2`; adjust the CONNECT /
-- REVOKE lines if it is not (bootstrap uses current_database()).
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gw2_web') THEN
    CREATE ROLE gw2_web LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gw2_worker') THEN
    CREATE ROLE gw2_worker LOGIN;
  END IF;
END $$;
ALTER ROLE gw2_web WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE gw2_worker WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT CONNECT ON DATABASE gw2 TO gw2_web, gw2_worker;
REVOKE ALL ON DATABASE gw2 FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO gw2_web, gw2_worker;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO gw2_web;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO gw2_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gw2_worker;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gw2_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO gw2_worker;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO gw2_worker;
