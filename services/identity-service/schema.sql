CREATE TABLE users(id uuid PRIMARY KEY, email text UNIQUE NOT NULL, password text NOT NULL, first_name text NOT NULL, role text NOT NULL DEFAULT 'student', level int NOT NULL DEFAULT 1);
CREATE TABLE sessions(id uuid PRIMARY KEY, user_id uuid REFERENCES users(id), expires_at timestamptz NOT NULL);
