import { createReadStream } from 'node:fs';
import { parse } from 'csv-parse';
import { normalizeHeaders, inferColumnType, createTable, insertRows } from './common.js';

const BATCH = 1000;

export async function importCsv({ filePath, delimiter = ',', conn, tableName }) {
  const parser = createReadStream(filePath).pipe(
    parse({ delimiter, bom: true, relax_column_count: true, skip_empty_lines: true }),
  );

  let headers = null;
  let columns = null;
  let batch = [];
  let okCount = 0;
  let inTransaction = false;

  const insertBatch = () => {
    if (columns === null) {
      const types = headers.map((_, index) => inferColumnType(batch.map((row) => row[index])));
      columns = headers.map((name, index) => ({ name, type: types[index] }));
      createTable(conn, tableName, columns);
      conn.exec('BEGIN');
      inTransaction = true;
    }
    okCount += insertRows(conn, tableName, columns, batch);
    batch = [];
  };

  try {
    for await (const record of parser) {
      if (headers === null) {
        headers = normalizeHeaders(record);
        continue;
      }
      batch.push(record);
      if (batch.length >= BATCH) insertBatch();
    }
    if (batch.length > 0) insertBatch();
    if (columns === null && headers !== null) {
      createTable(conn, tableName, headers.map((name) => ({ name, type: 'TEXT' })));
    }
    if (inTransaction) conn.exec('COMMIT');
  } catch (err) {
    if (inTransaction) {
      try {
        conn.exec('ROLLBACK');
      } catch {
        // transaction already gone
      }
    }
    parser.destroy();
    throw err;
  }

  return { table: tableName, okCount };
}
