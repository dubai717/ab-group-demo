// Local-only adapter for the pinned MIT-licensed mdb-reader 3.2.0.
// Do not import this module in the HTTP service or CI against real customer data.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = dirname(require.resolve('mdb-reader/package.json'));
const target = join(root, 'lib/node/data/complex/index.js');
const expected = 'b201c4c0ad336157e4bf9a845560c42c7e638f7608f8cac0196356a9de764218';
const sha = data => createHash('sha256').update(data).digest('hex');
let readerPromise;

// The hook is scoped to the pinned dependency module in this CLI process.
// Index each flat table once instead of rereading hundreds of MB per customer.
// Preserve original wrapper bytes for entries that cannot be decoded.
export async function accessReader() {
  if (!readerPromise) readerPromise = (async () => {
    if (sha(readFileSync(target)) !== expected) throw new Error('Unsupported attachment reader build');
    const source = readFileSync(new URL('./complex-adapter.txt', import.meta.url), 'utf8');
    const url = pathToFileURL(target).href;
    const hook = registerHooks({
      load(specifier, context, nextLoad) {
        return specifier === url ? { format: 'module', source, shortCircuit: true } : nextLoad(specifier, context);
      }
    });
    try {
      const { default: Reader } = await import('mdb-reader');
      return Reader;
    } finally { hook.deregister(); }
  })();
  return readerPromise;
}

export async function readCustomerAccess(path, tableName = 'Costomer') {
  const stat = statSync(path);
  if (!stat.isFile() || stat.size > 2 * 1024 ** 3 || stat.size === 0) throw new Error('Unsupported source file size');
  const source = readFileSync(path);
  const Reader = await accessReader();
  const reader = new Reader(source);
  if (!reader.getTableNames().includes(tableName)) throw new Error('Customer table not found');
  const table = reader.getTable(tableName);
  const columns = table.getColumns().map(({ name, type }) => ({ name, type }));
  const rowLimit=columns.some(c=>c.type==='complex'||c.type==='ole'||c.type==='binary')?10000:100000;
  const rows = table.getData({ rowLimit: rowLimit+1 });
  if (rows.length > rowLimit) throw new Error('Customer row limit exceeded; no records exported');
  return { columns, rows, sourceSha256: sha(source), sourceBytes: source.length, tableName };
}
