import test from 'node:test';
import assert from 'node:assert/strict';
import { isSensitiveColumn, maskValue, typeLabel } from '../../public/mask.js';

test('sensitive column names match whole or prefixed tokens', () => {
  for (const name of ['no_telp', 'telp', 'nik', 'NIK_warga', 'email', 'email_alt', 'hp', 'no_wa', 'wa', 'phone_number', 'alamat', 'kartu_kredit', 'password', 'api_token', 'no_hp']) {
    assert.equal(isSensitiveColumn(name), true, name);
  }
  for (const name of ['warna', 'nama', 'jumlah', 'note', 'watcher', 'harga', 'highest', 'total']) {
    assert.equal(isSensitiveColumn(name), false, name);
  }
});

test('maskValue keeps the outer characters and hides the middle', () => {
  assert.equal(maskValue('081244550901'), '0812••••0901');
  assert.equal(maskValue('1101021208850001'), '1101••••0001');
  assert.equal(maskValue('1234567'), '••••');
  assert.equal(maskValue(12345678), '1234••••5678');
  assert.equal(maskValue(null), '');
});

test('typeLabel maps declared types to badge text', () => {
  assert.equal(typeLabel('text'), 'TEXT');
  assert.equal(typeLabel(''), '');
  assert.equal(typeLabel(null), '');
  assert.equal(typeLabel('integer'), 'INTEGER');
  assert.equal(typeLabel('int(11)'), 'INTEGER');
  assert.equal(typeLabel('REAL'), 'REAL');
  assert.equal(typeLabel('varchar(255)'), 'VARCHAR');
  assert.equal(typeLabel('character varying(100)'), 'CHARACTER');
  assert.equal(typeLabel('   '), '');
});
