// Turning a drop or a paste into a plain list of files, folders included.

export type Incoming = { path: string; file: File };

// Files that systems leave inside folders. Nobody means to compress these.
const JUNK = /^(\.|Thumbs\.db$|desktop\.ini$)/i;

/**
 * Must be called straight from the event: the browser empties the list as soon
 * as the event is over, so every entry is taken before the first wait.
 */
export async function collectFiles(dt: DataTransfer): Promise<Incoming[]> {
  const roots = [...dt.items].filter((i) => i.kind === 'file')
    .map((i) => ({ entry: i.webkitGetAsEntry?.() ?? null, file: i.getAsFile() }));
  if (!roots.length) return [...dt.files].map((file) => ({ path: file.name, file }));

  const found: Incoming[] = [];
  for (const { entry, file } of roots) {
    if (entry?.isDirectory) await walk(entry as FileSystemDirectoryEntry, '', found);
    else if (file) found.push({ path: file.name, file });
  }
  return found;
}

async function walk(folder: FileSystemDirectoryEntry, parent: string, found: Incoming[]): Promise<void> {
  const path = `${parent}${folder.name}/`;
  const reader = folder.createReader();
  for (;;) {
    // Gives at most 100 at a time, and an empty list once there are no more.
    // A folder that can't be read is passed over, so the others still arrive.
    const entries = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no)).catch(() => []);
    if (!entries.length) return;
    for (const entry of entries) {
      if (JUNK.test(entry.name)) continue;
      if (entry.isDirectory) { await walk(entry as FileSystemDirectoryEntry, path, found); continue; }
      const file = await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no)).catch(() => null);
      if (file) found.push({ path: path + entry.name, file });
    }
  }
}
