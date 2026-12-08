CREATE TABLE rooms (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '',
 visibility TEXT NOT NULL CHECK(visibility IN ('public','private')),
 owner TEXT, invite_token TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','paused','closed')),
 capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 10000),
 max_chars INTEGER NOT NULL CHECK(max_chars BETWEEN 1 AND 100),
 cooldown_seconds INTEGER NOT NULL CHECK(cooldown_seconds BETWEEN 0 AND 60),
 allow_consecutive INTEGER NOT NULL DEFAULT 0 CHECK(allow_consecutive IN (0,1)),
 auto_next INTEGER NOT NULL DEFAULT 0 CHECK(auto_next IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 create_request_id TEXT UNIQUE, create_fingerprint TEXT,last_request_id TEXT,last_fingerprint TEXT
);
INSERT INTO rooms(id,title,visibility,invite_token,capacity,max_chars,cooldown_seconds,auto_next,created_at,updated_at)
SELECT 'lobby','公共接龙','public',lower(hex(randomblob(24))),500,max_chars,cooldown_seconds,1,CAST(unixepoch('subsec')*1000 AS INTEGER),CAST(unixepoch('subsec')*1000 AS INTEGER) FROM game_settings WHERE id=1;
CREATE TABLE room_members (
 room_id TEXT NOT NULL REFERENCES rooms(id), player TEXT NOT NULL,
 joined_at INTEGER NOT NULL, banned INTEGER NOT NULL DEFAULT 0 CHECK(banned IN (0,1)),
 PRIMARY KEY(room_id,player)
);
CREATE INDEX members_player ON room_members(player,joined_at DESC);
CREATE TABLE site_config(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL,version INTEGER NOT NULL,last_request_id TEXT);
INSERT INTO site_config VALUES(1,'{}',1,NULL);

-- Rebuild constraints inside the migration transaction; preserve all original rows and rowids.
CREATE TABLE games_v2 (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL DEFAULT '',
 count INTEGER NOT NULL DEFAULT 0 CHECK(count BETWEEN 0 AND 10000), last_player TEXT,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','archived')),
 is_current INTEGER NOT NULL DEFAULT 1 CHECK(is_current IN (0,1)),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 title_pending INTEGER NOT NULL DEFAULT 0, title_player TEXT, title_request_id TEXT,
 room_id TEXT NOT NULL DEFAULT 'lobby' REFERENCES rooms(id),
 capacity INTEGER NOT NULL DEFAULT 500 CHECK(capacity BETWEEN 1 AND 10000),
 CHECK(count<=capacity)
);
INSERT INTO games_v2(rowid,id,title,text,count,last_player,status,is_current,created_at,updated_at,title_pending,title_player,title_request_id)
SELECT rowid,id,title,text,count,last_player,status,is_current,created_at,updated_at,title_pending,title_player,title_request_id FROM games;
CREATE TABLE turns_v2 (
 request_id TEXT PRIMARY KEY,game_id TEXT NOT NULL REFERENCES games_v2(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 10000),char TEXT NOT NULL,player TEXT NOT NULL,created_at INTEGER NOT NULL,
 char_count INTEGER NOT NULL DEFAULT 1 CHECK(char_count BETWEEN 1 AND 100),is_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1)),
 UNIQUE(game_id,position)
);
INSERT INTO turns_v2(rowid,request_id,game_id,position,char,player,created_at,char_count,is_admin) SELECT rowid,request_id,game_id,position,char,player,created_at,char_count,is_admin FROM turns;
DROP TABLE turns;
DROP TABLE games;
ALTER TABLE games_v2 RENAME TO games;
ALTER TABLE turns_v2 RENAME TO turns;
CREATE UNIQUE INDEX one_current_game ON games(room_id) WHERE is_current=1;
CREATE UNIQUE INDEX unique_title_request ON games(title_request_id) WHERE title_request_id IS NOT NULL;
CREATE INDEX games_created ON games(room_id,created_at DESC);
CREATE INDEX turns_player_time ON turns(player,created_at DESC);
CREATE TRIGGER game_insert_revision AFTER INSERT ON games BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER game_update_revision AFTER UPDATE ON games BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER turn_position_guard BEFORE INSERT ON turns BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM games WHERE id=NEW.game_id AND is_current=1 AND status='open' AND NEW.position=count+1 AND count+NEW.char_count<=capacity AND length(NEW.char)=NEW.char_count) THEN RAISE(ABORT,'invalid turn position or capacity') END;
END;
CREATE TRIGGER append_character AFTER INSERT ON turns BEGIN
 UPDATE games SET text=text||NEW.char,count=count+NEW.char_count,last_player=NEW.player,
 status=CASE WHEN count+NEW.char_count=capacity THEN 'closed' ELSE 'open' END,
 title_pending=CASE WHEN count+NEW.char_count=capacity THEN 1 ELSE 0 END,updated_at=NEW.created_at WHERE id=NEW.game_id;
 UPDATE games SET is_current=0 WHERE id=NEW.game_id AND count=capacity AND (SELECT auto_next FROM rooms WHERE id=room_id)=1;
 INSERT INTO games(id,title,last_player,created_at,updated_at,room_id,capacity)
 SELECT lower(hex(randomblob(16))),'第 '||(SELECT count(*)+1 FROM games g WHERE g.room_id=old.room_id)||' 篇 · 等你落笔',NEW.player,NEW.created_at,NEW.created_at,old.room_id,r.capacity
 FROM games old JOIN rooms r ON r.id=old.room_id WHERE old.id=NEW.game_id AND old.count=old.capacity AND r.auto_next=1
 AND NOT EXISTS(SELECT 1 FROM games g WHERE g.room_id=old.room_id AND g.is_current=1);
END;
DROP TRIGGER settings_revision;
DROP TABLE game_settings;
CREATE TRIGGER room_insert_revision AFTER INSERT ON rooms BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER room_update_revision AFTER UPDATE ON rooms BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER member_insert_revision AFTER INSERT ON room_members BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER member_update_revision AFTER UPDATE ON room_members BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER site_update_revision AFTER UPDATE ON site_config BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
UPDATE relay_meta SET revision=revision+1 WHERE id=1;
