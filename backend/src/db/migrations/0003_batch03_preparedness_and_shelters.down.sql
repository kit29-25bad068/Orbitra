-- ORBITRA Phase 4 Migration 0003 Rollback: Batch 03 Preparedness & Shelters

DROP TABLE IF EXISTS shelters;
DROP TABLE IF EXISTS emergency_contacts;
DROP TABLE IF EXISTS emergency_checklists;
DROP TABLE IF EXISTS preparedness_guides;

DROP TYPE IF EXISTS shelter_operational_status;
DROP TYPE IF EXISTS preparedness_hazard_type;
