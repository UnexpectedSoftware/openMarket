function tableColumns(database, table) {
  return database.prepare(`PRAGMA table_info(${table})`).all();
}

function hasColumn(database, table, column) {
  return tableColumns(database, table).some(columnInfo => columnInfo.name === column);
}

function ensureColumn(database, table, column, definition) {
  if (!hasColumn(database, table, column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export {hasColumn, ensureColumn};
