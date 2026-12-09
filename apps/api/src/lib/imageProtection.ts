import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { ensureDir, pathExists, readJSON, withLock, writeJSON } from "./storage.js";
import type { MediaItem } from "../types.js";

/**
 * Uploaded photos are never served as uploaded. The original is kept in a
 * private folder next to the public "files" folder (it is not under
 * /uploads), and the website only gets resized WebP copies with the EXIF data
 * (camera, GPS) removed, a copyright note in their metadata and a discreet
 * watermark.
 */

export const ORIGINALS_FOLDER = "originals";
const LARGE_WIDTH = 1600;
const THUMB_WIDTH = 800;
const WEBP_QUALITY = 80;
const WATERMARK_SHARE = 0.26; // watermark width relative to the image width
const COPYRIGHT = "© Casa Baia Sant Anna – casa-baia-sant-anna.com";
const watermarkFile = path.resolve(import.meta.dirname, "../../assets/watermark.svg");

let watermarkSvg: Promise<Buffer> | undefined;
const loadWatermark = () => (watermarkSvg ??= readFile(watermarkFile));

export class InvalidImageError extends Error {}

type Variant = { filename: string; width: number; height: number };

async function renderVariant(input: Buffer, maxWidth: number, filename: string, filesDir: string): Promise<Variant> {
  const metadata = await sharp(input).metadata();
  // autoOrient holds the dimensions after applying the EXIF orientation.
  const sourceWidth = metadata.autoOrient?.width ?? metadata.width;
  const sourceHeight = metadata.autoOrient?.height ?? metadata.height;
  if (!sourceWidth || !sourceHeight) throw new InvalidImageError("The image has no dimensions.");

  const width = Math.min(maxWidth, sourceWidth);
  const height = Math.round((sourceHeight * width) / sourceWidth);

  const watermarkWidth = Math.max(120, Math.round(width * WATERMARK_SHARE));
  const watermark = await sharp(await loadWatermark()).resize({ width: Math.min(watermarkWidth, width - 16) }).png().toBuffer({ resolveWithObject: true });
  const margin = Math.max(8, Math.round(width * 0.02));

  const output = await sharp(input, { animated: false })
    .autoOrient()
    .resize({ width, height, fit: "fill" })
    .composite([{
      input: watermark.data,
      left: Math.max(0, width - watermark.info.width - margin),
      top: Math.max(0, height - watermark.info.height - margin),
    }])
    // Without keepMetadata/withMetadata sharp drops all input metadata; withExif
    // writes only the copyright fields below.
    .withExif({ IFD0: { Copyright: COPYRIGHT, Artist: "Casa Baia Sant Anna" } })
    .webp({ quality: WEBP_QUALITY })
    .toBuffer();

  await writeFile(path.join(filesDir, filename), output);
  return { filename, width, height };
}

/** Writes the public copies of an image and returns the fields to store on its media item. */
export async function createPublicVariants(input: Buffer, id: string, filesDir: string) {
  try {
    await sharp(input).metadata();
  } catch (error) {
    throw new InvalidImageError(error instanceof Error ? error.message : "Unreadable image.");
  }
  await ensureDir(filesDir);
  const large = await renderVariant(input, LARGE_WIDTH, `${id}-${LARGE_WIDTH}.webp`, filesDir);
  const thumb = await renderVariant(input, THUMB_WIDTH, `${id}-${THUMB_WIDTH}.webp`, filesDir);
  return { filename: large.filename, thumbFilename: thumb.filename, mimeType: "image/webp", width: large.width, height: large.height };
}

async function removeIfPresent(file: string) {
  await unlink(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

/** Deletes every file that belongs to a media item: public copies and the private original. */
export async function removeMediaFiles(item: MediaItem, filesDir: string) {
  const originalsDir = path.join(path.dirname(filesDir), ORIGINALS_FOLDER);
  await removeIfPresent(path.join(filesDir, item.filename));
  if (item.thumbFilename) await removeIfPresent(path.join(filesDir, item.thumbFilename));
  if (item.originalFilename) await removeIfPresent(path.join(originalsDir, item.originalFilename));
}

/**
 * Converts media items from before image protection: their original is still
 * public in "files". It gets public copies, then moves to the private folder.
 * Safe to run repeatedly; already converted items are skipped.
 */
export async function protectExistingMedia(indexFile: string, filesDir: string) {
  const originalsDir = path.join(path.dirname(filesDir), ORIGINALS_FOLDER);
  return withLock(indexFile, async () => {
    const items = await readJSON<MediaItem[]>(indexFile, []);
    const pending = items.filter((item) => !item.originalFilename);
    if (pending.length === 0) return 0;

    await ensureDir(originalsDir);
    const moves: Array<{ from: string; to: string }> = [];
    let converted = 0;
    const updated: MediaItem[] = [];
    for (const item of items) {
      if (item.originalFilename) {
        updated.push(item);
        continue;
      }
      const source = path.join(filesDir, item.filename);
      if (!(await pathExists(source))) {
        console.warn(`[images] ${item.filename} is missing; skipped.`);
        updated.push(item);
        continue;
      }
      try {
        const variants = await createPublicVariants(await readFile(source), item.id, filesDir);
        updated.push({ ...item, ...variants, originalFilename: item.filename });
        moves.push({ from: source, to: path.join(originalsDir, item.filename) });
        converted += 1;
      } catch (error) {
        console.error(`[images] ${item.filename} could not be converted; it stays as it is.`, error);
        updated.push(item);
      }
    }
    // Point the index at the new copies first, then take the originals out of
    // the public folder, so the site never references a missing file.
    await writeJSON(indexFile, updated);
    for (const move of moves) await rename(move.from, move.to);
    return converted;
  });
}
