import InvalidBackupError from './InvalidBackupError';

/**
 * Migration names from the manifest and from the backup file, without duplicates.
 * Manifest order is kept. Names that exist only in the file are appended.
 * @param {string[]} manifestNames
 * @param {string[]} databaseNames
 * @returns {string[]}
 */
export function combinedSchemaMigrations(manifestNames, databaseNames) {
  const names = [];
  const seen = new Set();
  appendNames(names, seen, manifestNames);
  appendNames(names, seen, databaseNames);
  return names;
}

/**
 * Names in the backup that this application does not know.
 * An older backup, with fewer names, is empty here. A newer one is not.
 * @param {string[]} present
 * @param {string[]} known
 * @returns {string[]}
 */
export function unknownSchemaMigrations(present, known) {
  if (!Array.isArray(present) || !Array.isArray(known)) {
    throw new InvalidBackupError({field: 'schemaMigrations'});
  }
  const knownSet = new Set(known);
  return present.filter(name => !knownSet.has(name));
}

/**
 * @param {string[]} names
 * @param {Set<string>} seen
 * @param {string[]} more
 * @returns {void}
 */
function appendNames(names, seen, more) {
  if (!Array.isArray(more)) {
    throw new InvalidBackupError({field: 'schemaMigrations'});
  }
  more.forEach(name => {
    if (seen.has(name)) {
      return;
    }
    seen.add(name);
    names.push(name);
  });
}
