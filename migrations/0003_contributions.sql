-- Existing turns retain a size of one; no story text or title is rewritten.
ALTER TABLE turns ADD COLUMN char_count INTEGER NOT NULL DEFAULT 1 CHECK(char_count BETWEEN 1 AND 100);
ALTER TABLE turns ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1));
DROP TRIGGER append_character;
CREATE TRIGGER append_character AFTER INSERT ON turns BEGIN
 UPDATE games SET text=text||NEW.char,count=count+NEW.char_count,last_player=NEW.player,
 status=CASE WHEN count+NEW.char_count=500 THEN 'closed' ELSE 'open' END,
 title_pending=CASE WHEN count+NEW.char_count=500 THEN 1 ELSE 0 END,updated_at=NEW.created_at
 WHERE id=NEW.game_id;
 UPDATE games SET is_current=0 WHERE id=NEW.game_id AND count=500;
 INSERT INTO games(id,title,last_player,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),'第 '||(SELECT count(*)+1 FROM games)||' 篇 · 等你落笔',NEW.player,NEW.created_at,NEW.created_at
 FROM games WHERE id=NEW.game_id AND count=500
 AND NOT EXISTS(SELECT 1 FROM games WHERE is_current=1);
END;
