CREATE TABLE profiles(user_id uuid PRIMARY KEY, level int NOT NULL, target int NOT NULL, balance int NOT NULL DEFAULT 0);
CREATE TABLE checkins(user_id uuid REFERENCES profiles(user_id), day date NOT NULL, PRIMARY KEY(user_id,day));
CREATE TABLE vocabulary_progress(user_id uuid REFERENCES profiles(user_id), word_id uuid NOT NULL, status text NOT NULL, PRIMARY KEY(user_id,word_id));
CREATE TABLE rewards(match_id uuid NOT NULL, user_id uuid REFERENCES profiles(user_id), reward_type text NOT NULL, day date NOT NULL, amount int NOT NULL, PRIMARY KEY(match_id,user_id,reward_type));
CREATE TABLE assessed(id uuid PRIMARY KEY, user_id uuid REFERENCES profiles(user_id), status text NOT NULL, result jsonb, version int NOT NULL DEFAULT -1);
CREATE TABLE inbox(event_id uuid PRIMARY KEY);
