CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  request_key TEXT NOT NULL UNIQUE,
  request_hash TEXT NOT NULL,
  service TEXT NOT NULL CHECK (service IN ('vvip','vip','hair','styling')),
  price INTEGER NOT NULL CHECK (price > 0),
  appointment_date TEXT NOT NULL,
  appointment_time TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','cancelled')),
  expires_at INTEGER,
  deposit_verified_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  mutation_token TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX bookings_date_idx ON bookings(appointment_date, starts_at);
CREATE INDEX bookings_expiry_idx ON bookings(status, expires_at);
CREATE TABLE availability_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  start_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_date TEXT NOT NULL,
  end_time TEXT NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX availability_blocks_range_idx ON availability_blocks(starts_at, ends_at);
CREATE TABLE slot_locks (
  slot_start INTEGER PRIMARY KEY NOT NULL,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('booking','block')),
  owner_id TEXT NOT NULL,
  expires_at INTEGER
);
CREATE INDEX slot_locks_owner_idx ON slot_locks(owner_type, owner_id);
CREATE INDEX slot_locks_expiry_idx ON slot_locks(expires_at);
CREATE TABLE admin_account (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX admin_sessions_expiry_idx ON admin_sessions(expires_at);
CREATE TABLE rate_limits (
  bucket_key TEXT PRIMARY KEY NOT NULL,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX rate_limits_expiry_idx ON rate_limits(expires_at);
