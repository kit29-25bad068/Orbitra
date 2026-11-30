-- ORBITRA Phase 7 Migration 0006 Rollback: Batch 06 Prioritization, Resources & Assignments

-- 1. Drop Inventory Ledger & Items
DROP TABLE IF EXISTS resource_inventory_movements;
DROP TABLE IF EXISTS resource_inventory_items;

-- 2. Drop Assignment Child Tables & Assignments
DROP TABLE IF EXISTS resolution_reports;
DROP TABLE IF EXISTS field_updates;
DROP TABLE IF EXISTS assignment_household_outcomes;
DROP TABLE IF EXISTS assignment_status_history;
DROP TABLE IF EXISTS assignment_members;
DROP TABLE IF EXISTS assignments;

-- 3. Drop Teams, Resources & Availability
DROP TABLE IF EXISTS team_members;
DROP TABLE IF EXISTS response_teams;
DROP TABLE IF EXISTS resource_availability;
DROP TABLE IF EXISTS resources;
DROP TABLE IF EXISTS resource_categories;

-- 4. Drop Priority History
DROP TABLE IF EXISTS incident_priority_history;

-- 5. Drop Batch 06 Enums in reverse order
DROP TYPE IF EXISTS inventory_movement_type;
DROP TYPE IF EXISTS field_update_sync_conflict_status;
DROP TYPE IF EXISTS household_outcome_status;
DROP TYPE IF EXISTS assignment_history_actor_type;
DROP TYPE IF EXISTS assignment_status;
DROP TYPE IF EXISTS team_member_role;
DROP TYPE IF EXISTS resource_status;
DROP TYPE IF EXISTS resource_type_enum;
DROP TYPE IF EXISTS resource_category_kind;
