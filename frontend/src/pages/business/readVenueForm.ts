export async function readVenueForm(form: HTMLFormElement, currentLogo?: string | null) {
  const { logo: file, ...fields } = Object.fromEntries(new FormData(form));
  if (!(file instanceof File) || !file.size) {
    if (!currentLogo) throw new Error('Upload a venue logo.');
    return fields;
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Upload a PNG, JPEG or WebP logo.');
  if (file.size > 256 * 1024) throw new Error('The logo must be 256 KB or smaller.');
  const logo = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The logo could not be read.'));
    reader.readAsDataURL(file);
  });
  return { ...fields, logo };
}
