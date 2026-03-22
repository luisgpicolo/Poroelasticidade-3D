-- Poroelasticidade-3D Database Initialization
-- TimescaleDB + PostgreSQL schema for poroelastic simulation platform

-- Create MLflow backend database (used by MLflow tracking server)
CREATE DATABASE mlflow;

-- Create TimescaleDB extension
CREATE EXTENSION IF NOT EXISTS timescaledb CASCADE;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Create application schemas
CREATE SCHEMA IF NOT EXISTS simulations;
CREATE SCHEMA IF NOT EXISTS analytics;

-- ============================================================
-- USERS
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email           VARCHAR(255) NOT NULL UNIQUE,
    hashed_password TEXT NOT NULL,
    full_name       VARCHAR(255) NOT NULL,
    institution     VARCHAR(255),
    role            VARCHAR(50) NOT NULL DEFAULT 'researcher',
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users (email);

-- ============================================================
-- PROJECTS
-- ============================================================
CREATE TABLE IF NOT EXISTS projects (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    owner_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            VARCHAR(255) NOT NULL,
    description     TEXT,
    is_public       BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_projects_owner ON projects (owner_id);

-- ============================================================
-- SIMULATIONS
-- ============================================================
CREATE TYPE simulation_status AS ENUM (
    'pending',
    'queued',
    'preprocessing',
    'running',
    'postprocessing',
    'completed',
    'failed',
    'cancelled'
);

CREATE TABLE IF NOT EXISTS simulations.simulations (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    project_id          UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    created_by          UUID NOT NULL REFERENCES users(id),
    name                VARCHAR(255) NOT NULL,
    description         TEXT,
    status              simulation_status NOT NULL DEFAULT 'pending',

    -- Simulation parameters (JSON for flexibility)
    mesh_config         JSONB NOT NULL DEFAULT '{}',
    material_properties JSONB NOT NULL DEFAULT '{}',
    boundary_conditions JSONB NOT NULL DEFAULT '{}',
    solver_config       JSONB NOT NULL DEFAULT '{}',

    -- Poroelastic-specific parameters
    young_modulus       DOUBLE PRECISION,
    poisson_ratio       DOUBLE PRECISION,
    permeability        DOUBLE PRECISION,
    biot_coefficient    DOUBLE PRECISION DEFAULT 1.0,
    fluid_viscosity     DOUBLE PRECISION,
    porosity            DOUBLE PRECISION,

    -- Execution metadata
    celery_task_id      VARCHAR(255),
    worker_hostname     VARCHAR(255),
    num_elements        INTEGER,
    num_nodes           INTEGER,
    num_time_steps      INTEGER,
    current_time_step   INTEGER DEFAULT 0,
    progress_percent    REAL DEFAULT 0.0,

    -- Timing
    queued_at           TIMESTAMPTZ,
    started_at          TIMESTAMPTZ,
    completed_at        TIMESTAMPTZ,
    solve_time_seconds  DOUBLE PRECISION,

    -- Results
    results_s3_key      TEXT,
    error_message       TEXT,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_simulations_project ON simulations.simulations (project_id);
CREATE INDEX idx_simulations_status ON simulations.simulations (status);
CREATE INDEX idx_simulations_created_by ON simulations.simulations (created_by);
CREATE INDEX idx_simulations_celery_task ON simulations.simulations (celery_task_id);

-- ============================================================
-- SIMULATION METRICS (TimescaleDB hypertable)
-- ============================================================
CREATE TABLE IF NOT EXISTS analytics.simulation_metrics (
    time                TIMESTAMPTZ NOT NULL,
    simulation_id       UUID NOT NULL REFERENCES simulations.simulations(id) ON DELETE CASCADE,
    time_step           INTEGER NOT NULL,
    iteration           INTEGER,
    residual_norm       DOUBLE PRECISION,
    displacement_norm   DOUBLE PRECISION,
    pressure_norm       DOUBLE PRECISION,
    convergence_rate    DOUBLE PRECISION,
    wall_clock_seconds  DOUBLE PRECISION,
    memory_usage_mb     DOUBLE PRECISION
);

-- Convert to TimescaleDB hypertable for efficient time-series queries
SELECT create_hypertable('analytics.simulation_metrics', 'time', if_not_exists => TRUE);

CREATE INDEX idx_sim_metrics_sim_id ON analytics.simulation_metrics (simulation_id, time DESC);

-- ============================================================
-- MESH FILES
-- ============================================================
CREATE TABLE IF NOT EXISTS simulations.mesh_files (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    uploaded_by     UUID NOT NULL REFERENCES users(id),
    filename        VARCHAR(255) NOT NULL,
    file_format     VARCHAR(50) NOT NULL,
    s3_key          TEXT NOT NULL,
    file_size_bytes BIGINT,
    num_elements    INTEGER,
    num_nodes       INTEGER,
    element_type    VARCHAR(50),
    metadata        JSONB DEFAULT '{}',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_mesh_files_project ON simulations.mesh_files (project_id);

-- ============================================================
-- UPDATED_AT TRIGGER
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER trg_projects_updated_at
    BEFORE UPDATE ON projects
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER trg_simulations_updated_at
    BEFORE UPDATE ON simulations.simulations
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
