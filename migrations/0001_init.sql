PRAGMA foreign_keys = ON;
CREATE TABLE games (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 text TEXT NOT NULL DEFAULT '',
 count INTEGER NOT NULL DEFAULT 0 CHECK(count BETWEEN 0 AND 500),
 last_player TEXT,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','archived')),
 is_current INTEGER NOT NULL DEFAULT 1 CHECK(is_current IN (0,1)),
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX one_current_game ON games(is_current) WHERE is_current=1;
CREATE INDEX games_created ON games(created_at DESC);
CREATE TABLE turns (
 request_id TEXT PRIMARY KEY,
 game_id TEXT NOT NULL REFERENCES games(id),
 position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 500),
 char TEXT NOT NULL,
 player TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 UNIQUE(game_id,position)
);
CREATE INDEX turns_player_time ON turns(player,created_at DESC);
CREATE TRIGGER append_character AFTER INSERT ON turns BEGIN
 UPDATE games SET text=text||NEW.char,count=count+1,last_player=NEW.player,
 status=CASE WHEN count+1=500 THEN 'closed' ELSE 'open' END,updated_at=NEW.created_at
 WHERE id=NEW.game_id;
END;
INSERT INTO games(id,title,created_at,updated_at) VALUES('first-story','第一篇 · 故事从你开始',CAST(unixepoch('subsec')*1000 AS INTEGER),CAST(unixepoch('subsec')*1000 AS INTEGER));
