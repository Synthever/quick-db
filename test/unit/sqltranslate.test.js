import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { translateStatement } from '../../server/sqltranslate.js';

const run = (db, t) => { const r = translateStatement(t); if (!r.skip) db.exec(r.text); return r; };

test('mysql create table becomes runnable sqlite ddl', () => {
  const db = new DatabaseSync(':memory:');
  const sql = 'CREATE TABLE `users` (`id` int(11) NOT NULL AUTO_INCREMENT, `email` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL, `name` varchar(100) NOT NULL DEFAULT \'\', PRIMARY KEY (`id`), UNIQUE KEY `email_u` (`email`), KEY `idx_name` (`name`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
  const out = run(db, sql);
  assert.equal(out.skip, false);
  assert.match(out.text, /"id" INTEGER( NOT NULL)? PRIMARY KEY AUTOINCREMENT/);
  assert.match(out.text, /CONSTRAINT "email_u" UNIQUE \("email"\)/);
  assert.doesNotMatch(out.text, /AUTO_INCREMENT|ENGINE|CHARSET|COLLATE|idx_name/);
  const cols = db.prepare('SELECT * FROM pragma_table_info(?)').all('users').map((c) => c.name);
  assert.deepEqual(cols, ['id', 'email', 'name']);
});

test('mysql insert and skip statements', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, name TEXT)');
  run(db, 'INSERT INTO `users` VALUES (1,\'a@x.id\',\'Rey\')');
  assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 1);
  assert.equal(translateStatement('SET NAMES utf8mb4').skip, true);
  assert.equal(translateStatement('LOCK TABLES `users` WRITE').skip, true);
  assert.equal(translateStatement('/*!40101 SET @OLD = 1 */').skip, true);
  assert.equal(translateStatement('-- just a comment').skip, true);
});

test('postgres ddl and dml become runnable', () => {
  const db = new DatabaseSync(':memory:');
  const ddl = translateStatement(`CREATE TABLE public.users (id integer DEFAULT nextval('users_id_seq'::regclass) NOT NULL, name character varying(100), n serial, active boolean DEFAULT true, PRIMARY KEY (id))`);
  assert.doesNotMatch(ddl.text, /public\.|nextval|::|\bserial\b/i);
  db.exec(ddl.text);
  run(db, `INSERT INTO public.users (id, name, active) VALUES (1, 'a'::character varying, true)`);
  assert.equal(db.prepare('SELECT name FROM users WHERE id = 1').get().name, 'a');
  assert.equal(translateStatement('ALTER TABLE public.users OWNER TO postgres').skip, true);
  assert.equal(translateStatement('SELECT pg_catalog.setval(\'users_id_seq\', 1, true)').skip, true);
});
