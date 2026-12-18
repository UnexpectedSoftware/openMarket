import fs from 'fs';
import path from 'path';

/**
 * Version recorded in a backup manifest. The packaged app sets OPENMARKET_VERSION.
 * The CLI reads package.json from the working directory.
 * @returns {string}
 */
export default function appVersion() {
  if (process.env.OPENMARKET_VERSION) {
    return process.env.OPENMARKET_VERSION;
  }
  return versionFromPackage() || '0.0.0';
}

/**
 * @returns {string}
 */
function versionFromPackage() {
  try {
    const file = path.join(process.cwd(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof pkg.version === 'string' && pkg.version.trim() !== '') {
      return pkg.version;
    }
  } catch (error) {
    return '';
  }
  return '';
}
