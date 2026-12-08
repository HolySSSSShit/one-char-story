CREATE TABLE game_settings(id INTEGER PRIMARY KEY CHECK(id=1),max_chars INTEGER NOT NULL CHECK(max_chars BETWEEN 1 AND 100),cooldown_seconds INTEGER NOT NULL CHECK(cooldown_seconds BETWEEN 0 AND 60),version INTEGER NOT NULL,last_request_id TEXT);
INSERT INTO game_settings VALUES(1,10,3,1,NULL);
CREATE TRIGGER settings_revision AFTER UPDATE ON game_settings BEGIN
 UPDATE relay_meta SET revision=revision+1 WHERE id=1;
END;
CREATE TABLE migration_state(id INTEGER PRIMARY KEY CHECK(id=1),source_hash TEXT NOT NULL,imported_at INTEGER NOT NULL);
