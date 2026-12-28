import { statSync } from 'node:fs';
import exceljs from 'exceljs';
import { HttpError } from '../errors.js';
import { normalizeHeaders, inferColumnType, createTable, insertRows } from './common.js';

const { Workbook } = exceljs;

const MAX_BYTES = 200 * 1024 * 1024;
const SAMPLE = 1000;

function mapCell(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text ?? '').join('');
    if (typeof value.text === 'string') return value.text;
    if ('result' in value) return mapCell(value.result);
    if ('error' in value) return null;
  }
  return String(value);
}

function rowValues(ws, index) {
  const values = ws.getRow(index).values ?? [];
  return Array.isArray(values) ? values.slice(1) : Object.values(values);
}

export async function importXlsx({ filePath, conn, tableName, maxBytes = MAX_BYTES }) {
  if (statSync(filePath).size > maxBytes) {
    throw new HttpError(413, 'TOO_LARGE', 'file is too large to import');
  }
  const workbook = new Workbook();
  await workbook.xlsx.readFile(filePath);
  const worksheet = workbook.worksheets[0];
  if (!worksheet) throw new HttpError(422, 'EMPTY_FILE', 'workbook has no sheets');
  const headers = normalizeHeaders(rowValues(worksheet, 1).map((cell) => (cell ?? '')));
  if (headers.length === 0) throw new HttpError(422, 'EMPTY_FILE', 'no rows found');

  const rows = [];
  for (let index = 2; index <= worksheet.rowCount; index++) {
    const values = rowValues(worksheet, index);
    if (values.length === 0) continue;
    rows.push(headers.map((_, column) => mapCell(values[column])));
  }
  if (rows.length === 0) throw new HttpError(422, 'EMPTY_FILE', 'no rows found');

  const columns = headers.map((name, column) => ({
    name,
    type: inferColumnType(rows.slice(0, SAMPLE).map((row) => row[column])),
  }));
  createTable(conn, tableName, columns);
  conn.exec('BEGIN');
  try {
    const okCount = insertRows(conn, tableName, columns, rows);
    conn.exec('COMMIT');
    return { table: tableName, okCount };
  } catch (err) {
    try {
      conn.exec('ROLLBACK');
    } catch {
      // transaction already gone
    }
    throw err;
  }
}
