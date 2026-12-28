import * as fs from 'fs';

/**
 * Deletes folders after a test. It has to be asynchronous, as Windows can't
 * delete a folder until the hg server in it has been told to stop and has.
 */
export async function removeFolders(...folders: string[]): Promise<void> {
  await Promise.all(
    folders.map((folder) =>
      fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 10 }),
    ),
  );
}
