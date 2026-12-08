CREATE TABLE comments (
 id TEXT PRIMARY KEY,request_id TEXT NOT NULL UNIQUE,
 game_id TEXT NOT NULL REFERENCES games(id),player TEXT NOT NULL,
 body TEXT NOT NULL,reply_to TEXT REFERENCES comments(id),
 created_at INTEGER NOT NULL,
 hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0,1))
);
CREATE INDEX comments_game_time ON comments(game_id,created_at DESC);
CREATE INDEX comments_player_time ON comments(player,created_at DESC);
CREATE TABLE comment_likes (
 comment_id TEXT NOT NULL REFERENCES comments(id),player TEXT NOT NULL,created_at INTEGER NOT NULL,
 PRIMARY KEY(comment_id,player)
);
CREATE TRIGGER comment_insert_revision AFTER INSERT ON comments BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER comment_update_revision AFTER UPDATE ON comments BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER like_insert_revision AFTER INSERT ON comment_likes BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
CREATE TRIGGER like_delete_revision AFTER DELETE ON comment_likes BEGIN UPDATE relay_meta SET revision=revision+1 WHERE id=1; END;
UPDATE relay_meta SET revision=revision+1 WHERE id=1;
