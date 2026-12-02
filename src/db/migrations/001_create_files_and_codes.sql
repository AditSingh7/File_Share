-- 001: files and their short-lived codes.
-- The rules live in the schema too, not only in JS: the database refuses bad data even if
-- a future bug in the app tries to write it.

CREATE TABLE files (
  id               uuid        PRIMARY KEY,
  storage_key      text        NOT NULL UNIQUE,          -- name in storage; never sent to clients
  original_name    text        NOT NULL CHECK (length(original_name) BETWEEN 1 AND 255),
  mime_type        text        NOT NULL,
  size_bytes       bigint      NOT NULL CHECK (size_bytes >= 0),
  owner_token_hash bytea       NOT NULL CHECK (length(owner_token_hash) = 32),  -- SHA-256
  created_at       timestamptz NOT NULL,
  delete_at        timestamptz NOT NULL,
  CHECK (delete_at > created_at)
);

-- The cleanup job asks "which files are past delete_at?" every minute.
CREATE INDEX files_delete_at_idx ON files (delete_at);

CREATE TABLE codes (
  code       char(6)     PRIMARY KEY CHECK (code ~ '^[0-9]{6}$'),
  -- ON DELETE CASCADE: deleting a file deletes its code in the same statement, so a code can
  -- never point at a file that no longer exists.
  file_id    uuid        NOT NULL UNIQUE REFERENCES files (id) ON DELETE CASCADE,  -- UNIQUE = one code per file
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);

CREATE INDEX codes_expires_at_idx ON codes (expires_at);
