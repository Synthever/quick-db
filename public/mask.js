const SENSITIVE_PREFIXES = [
  'telp',
  'telepon',
  'phone',
  'whatsapp',
  'nik',
  'ktp',
  'email',
  'passw',
  'secret',
  'token',
  'rekening',
  'norek',
  'kartu',
  'card',
  'alamat',
];
const SENSITIVE_EXACT = ['wa', 'hp'];
const KNOWN_TYPES = ['TEXT', 'INTEGER', 'REAL', 'BLOB', 'NUMERIC'];
const INTEGER_ALIASES = ['INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'MEDIUMINT'];

export function isSensitiveColumn(name) {
  return String(name ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .some((token) => SENSITIVE_EXACT.includes(token) || SENSITIVE_PREFIXES.some((word) => token.startsWith(word)));
}

export function maskValue(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (text.length < 8) return '••••';
  return `${text.slice(0, 4)}••••${text.slice(-4)}`;
}

export function typeLabel(type) {
  const text = String(type ?? '').trim().toUpperCase();
  if (text === '') return '';
  const head = text.split('(')[0].trim();
  if (KNOWN_TYPES.includes(head)) return head;
  if (INTEGER_ALIASES.includes(head)) return 'INTEGER';
  return head.slice(0, 10).trim();
}
