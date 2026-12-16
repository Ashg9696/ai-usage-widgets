import fs from 'node:fs';

const CHUNK = 1 << 20; // 1 MiB

/**
 * Lee las líneas completas nuevas de `file` a partir de `offset` (bytes).
 * Una línea final sin '\n' se deja para la próxima lectura.
 * Devuelve el nuevo offset (siempre al inicio de una línea).
 */
export async function readNewLines(file, offset, onLine) {
  const stat = await fs.promises.stat(file);
  if (stat.size < offset) offset = 0; // archivo truncado o reemplazado
  if (stat.size === offset) return { offset, size: stat.size, mtime: stat.mtimeMs };

  const fh = await fs.promises.open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    let pos = offset;
    let consumed = offset;
    let carry = null;

    while (pos < stat.size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, stat.size - pos), pos);
      if (!bytesRead) break;
      pos += bytesRead;

      const data = carry ? Buffer.concat([carry, buf.subarray(0, bytesRead)]) : buf.subarray(0, bytesRead);
      let start = 0;
      let nl;
      while ((nl = data.indexOf(10, start)) !== -1) {
        if (nl > start) onLine(data.toString('utf8', start, nl));
        start = nl + 1;
      }
      consumed = pos - (data.length - start);
      carry = start < data.length ? Buffer.from(data.subarray(start)) : null;
    }
    return { offset: consumed, size: stat.size, mtime: stat.mtimeMs };
  } finally {
    await fh.close();
  }
}
