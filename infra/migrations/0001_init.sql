-- QSHIFT storage schema, migration 0001.
-- Portable PostgreSQL (no extensions). The API in this release keeps reports in
-- memory; this schema is the persistence target and is applied by infra/migrate.sh.
-- Privacy: no table stores client IP addresses, user agents or wallet-to-client links.
BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  cluster     text   NOT NULL CHECK (cluster IN ('mainnet-beta','devnet','testnet','localnet')),
  address     text   NOT NULL CHECK (length(address) BETWEEN 32 AND 44),
  first_seen  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cluster, address)
);

CREATE TABLE snapshots (
  id            bigserial PRIMARY KEY,
  cluster       text   NOT NULL,
  genesis_hash  text   NOT NULL,
  address       text   NOT NULL,
  slot          bigint NOT NULL CHECK (slot >= 0),
  commitment    text   NOT NULL CHECK (commitment IN ('finalized','confirmed')),
  account_exists boolean NOT NULL,
  owner         text,
  executable    boolean NOT NULL,
  lamports      numeric(20,0) NOT NULL CHECK (lamports >= 0),
  data          bytea  NOT NULL,
  data_length   bigint NOT NULL,
  data_truncated boolean NOT NULL,
  data_sha256   text   NOT NULL CHECK (data_sha256 ~ '^[0-9a-f]{64}$'),
  retrieved_at  timestamptz NOT NULL,
  FOREIGN KEY (cluster, address) REFERENCES accounts (cluster, address),
  UNIQUE (cluster, address, slot, data_sha256)
);
CREATE INDEX snapshots_by_address_slot ON snapshots (cluster, address, slot DESC);

CREATE TABLE scan_runs (
  id            bigserial PRIMARY KEY,
  cluster       text   NOT NULL,
  target        text   NOT NULL,
  engine_version text  NOT NULL,
  ruleset       text   NOT NULL,
  slot_min      bigint,
  slot_max      bigint,
  coverage_complete boolean NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scan_runs_by_target ON scan_runs (cluster, target, created_at DESC);

CREATE TABLE manifests (
  digest        text PRIMARY KEY CHECK (digest ~ '^[0-9a-f]{64}$'),
  scan_run_id   bigint NOT NULL REFERENCES scan_runs (id) ON DELETE CASCADE,
  schema_version text  NOT NULL,
  body          jsonb  NOT NULL,
  created_at    timestamptz NOT NULL
);
CREATE INDEX manifests_by_created ON manifests (created_at DESC);

CREATE TABLE edges (
  scan_run_id   bigint NOT NULL REFERENCES scan_runs (id) ON DELETE CASCADE,
  from_address  text   NOT NULL,
  to_address    text   NOT NULL,
  edge_type     text   NOT NULL,
  role          text   NOT NULL,
  status        text   NOT NULL CHECK (status IN ('observed','inferred','declared')),
  field         text   NOT NULL,
  PRIMARY KEY (scan_run_id, from_address, to_address, role)
);
CREATE INDEX edges_by_holder ON edges (to_address);

CREATE TABLE findings (
  scan_run_id   bigint NOT NULL REFERENCES scan_runs (id) ON DELETE CASCADE,
  finding_id    text   NOT NULL,
  rule_id       text   NOT NULL,
  rule_version  integer NOT NULL,
  dimension     text   NOT NULL,
  severity      text   NOT NULL,
  state         text   NOT NULL,
  subject       text   NOT NULL,
  PRIMARY KEY (scan_run_id, finding_id)
);
CREATE INDEX findings_by_rule ON findings (rule_id);

CREATE TABLE capability_observations (
  id            bigserial PRIMARY KEY,
  cluster       text   NOT NULL,
  manifest_version text NOT NULL,
  feature       text   NOT NULL,
  state         text   NOT NULL,
  observed_slot bigint,
  observed_at   timestamptz NOT NULL DEFAULT now(),
  evidence      jsonb  NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX capability_observations_by_feature ON capability_observations (cluster, feature, observed_at DESC);

-- A claim proves control of one precise role at one time; it is not legal ownership.
CREATE TABLE verified_project_claims (
  id            bigserial PRIMARY KEY,
  cluster       text   NOT NULL,
  subject       text   NOT NULL,
  role          text   NOT NULL,
  claimant      text   NOT NULL,
  nonce         text   NOT NULL UNIQUE,
  origin        text   NOT NULL,
  purpose       text   NOT NULL,
  issued_at     timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL,
  verified_at   timestamptz,
  CHECK (expires_at > issued_at)
);

-- Filled only once an official registry exists. event_key makes replays idempotent.
CREATE TABLE registry_observations (
  event_key     text PRIMARY KEY,
  cluster       text   NOT NULL,
  account       text   NOT NULL,
  scheme        text   NOT NULL,
  kind          text   NOT NULL CHECK (kind IN ('register','remove')),
  slot          bigint NOT NULL,
  commitment    text   NOT NULL,
  rolled_back   boolean NOT NULL DEFAULT false
);
CREATE INDEX registry_observations_by_slot ON registry_observations (cluster, slot);

CREATE TABLE metric_buckets (
  metric        text   NOT NULL,
  cluster       text   NOT NULL,
  bucket_start  timestamptz NOT NULL,
  value         numeric,
  denominator   numeric,
  state         text   NOT NULL CHECK (state IN ('available','not-available','stale','unknown-denominator')),
  PRIMARY KEY (metric, cluster, bucket_start)
);

CREATE TABLE api_clients (
  id            bigserial PRIMARY KEY,
  name          text   NOT NULL,
  key_hash      text   NOT NULL UNIQUE,   -- hash of the API key; the key itself is never stored
  scopes        text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  revoked_at    timestamptz
);

CREATE TABLE watchlists (
  id            bigserial PRIMARY KEY,
  api_client_id bigint NOT NULL REFERENCES api_clients (id) ON DELETE CASCADE,  -- deleting a client deletes its watchlists
  cluster       text   NOT NULL,
  address       text   NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (api_client_id, cluster, address)
);

CREATE TABLE alert_events (
  event_key     text PRIMARY KEY,
  watchlist_id  bigint NOT NULL REFERENCES watchlists (id) ON DELETE CASCADE,
  kind          text   NOT NULL,
  detail        jsonb  NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usage_events (
  id            bigserial PRIMARY KEY,
  api_client_id bigint REFERENCES api_clients (id) ON DELETE CASCADE,
  route         text   NOT NULL,          -- route template only: no addresses, no query strings
  status        integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_events_by_client ON usage_events (api_client_id, created_at DESC);

CREATE TABLE jobs (
  job_key       text PRIMARY KEY,         -- idempotency key
  kind          text   NOT NULL,
  payload       jsonb  NOT NULL,
  attempts      integer NOT NULL DEFAULT 0,
  state         text   NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','dead')),
  run_after     timestamptz NOT NULL DEFAULT now(),
  last_error    text,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX jobs_ready ON jobs (state, run_after);

INSERT INTO schema_migrations (version) VALUES ('0001_init');
COMMIT;
