import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/** An app cannot "download": the file goes to the phone's share sheet (save, send, open). */
export async function shareFile(data: string | Uint8Array, name: string): Promise<void> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const { uri } = await Filesystem.writeFile({
    path: name,
    data: btoa(binary),
    directory: Directory.Cache,
  });
  await shareSheet({ title: name, files: [uri] });
}

export const shareLink = (title: string, url: string): Promise<void> => shareSheet({ title, url });

async function shareSheet(options: Parameters<typeof Share.share>[0]): Promise<void> {
  try {
    await Share.share(options);
  } catch (e) {
    // closing the sheet counts as an error there
    if (!(e instanceof Error) || !/cancel/iu.test(e.message)) throw e;
  }
}
