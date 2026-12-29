CREATE TABLE IF NOT EXISTS hits (
  ts INTEGER NOT NULL, host TEXT, bot TEXT, grp TEXT, ua TEXT, ip TEXT, asn INTEGER, org TEXT,
  path TEXT, status INTEGER, ms INTEGER
);
CREATE INDEX IF NOT EXISTS hits_ts ON hits(ts);
CREATE INDEX IF NOT EXISTS hits_bot ON hits(bot, ts);
