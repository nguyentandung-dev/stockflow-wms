-- Presentation preferences only; no identity, permissions or business-data rewrite.
CREATE TABLE user_preferences (
    user_id bigint PRIMARY KEY REFERENCES users(id),
    display_name varchar(80),
    language varchar(2) CHECK (language IN ('en', 'vi')),
    time_zone varchar(64) CHECK (time_zone IN ('Asia/Ho_Chi_Minh', 'UTC')),
    version bigint NOT NULL CHECK (version > 0),
    CHECK (display_name IS NULL OR (display_name = btrim(display_name)
        AND char_length(display_name) BETWEEN 1 AND 80
        AND display_name !~ '[[:cntrl:]<>]'))
);
