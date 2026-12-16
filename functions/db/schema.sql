CREATE TABLE IF NOT EXISTS transaction_lock (id INT PRIMARY KEY) ENGINE=InnoDB;
INSERT IGNORE INTO transaction_lock (id) VALUES (1);
CREATE TABLE IF NOT EXISTS records (
  kind VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  payload JSON NOT NULL,
  status VARCHAR(64) NOT NULL,
  due VARCHAR(32) CHARACTER SET ascii NOT NULL,
  parent VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (kind,id),
  KEY due_jobs (kind,status,due),
  KEY campaign_jobs (kind,parent)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS files (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  size INT UNSIGNED NOT NULL,
  content MEDIUMBLOB NOT NULL
) ENGINE=InnoDB;
