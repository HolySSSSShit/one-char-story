ALTER TABLE games ADD COLUMN title_pending INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN title_player TEXT;
ALTER TABLE games ADD COLUMN title_request_id TEXT;
CREATE UNIQUE INDEX unique_title_request ON games(title_request_id) WHERE title_request_id IS NOT NULL;
CREATE TABLE relay_meta(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
INSERT INTO relay_meta VALUES(1,1);
UPDATE games SET title_pending=1 WHERE status='closed' AND count=500;
CREATE TRIGGER game_insert_revision AFTER INSERT ON games BEGIN
 UPDATE relay_meta SET revision=revision+1 WHERE id=1;
END;
CREATE TRIGGER game_update_revision AFTER UPDATE ON games BEGIN
 UPDATE relay_meta SET revision=revision+1 WHERE id=1;
END;
DROP TRIGGER append_character;
CREATE TRIGGER append_character AFTER INSERT ON turns BEGIN
 UPDATE games SET text=text||NEW.char,count=count+1,last_player=NEW.player,
 status=CASE WHEN count+1=500 THEN 'closed' ELSE 'open' END,
 title_pending=CASE WHEN count+1=500 THEN 1 ELSE 0 END,updated_at=NEW.created_at
 WHERE id=NEW.game_id;
 UPDATE games SET is_current=0 WHERE id=NEW.game_id AND count=500;
 INSERT INTO games(id,title,last_player,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),'第 '||(SELECT count(*)+1 FROM games)||' 篇 · 等你落笔',NEW.player,NEW.created_at,NEW.created_at
 FROM games WHERE id=NEW.game_id AND count=500
 AND NOT EXISTS(SELECT 1 FROM games WHERE is_current=1);
END;
-- If the previous release was already sealed, start the next story without deleting it.
UPDATE games SET is_current=0 WHERE is_current=1 AND count=500;
INSERT INTO games(id,title,created_at,updated_at)
SELECT lower(hex(randomblob(16))),'第 '||(SELECT count(*)+1 FROM games)||' 篇 · 等你落笔',CAST(unixepoch('subsec')*1000 AS INTEGER),CAST(unixepoch('subsec')*1000 AS INTEGER)
WHERE NOT EXISTS(SELECT 1 FROM games WHERE is_current=1);
